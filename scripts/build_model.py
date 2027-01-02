"""Build the web version of the lounger from the original Blender export.

    npm run model
    (blender -b --factory-startup --python scripts/build_model.py)

Reads   assets/deckchair.glb            never written to
Writes  public/models/deckchair-web.glb

Dimensions are measured from the source file, so a re-export with the same
object names can go straight through. The output is in metres, with the floor
at zero, and every optional part is its own node.

The source is the styling model. What makes the chair usable is added here: a
roof raised for headroom, a reclining back, a folding screen arm, a fridge
drawer, a side tray, and the power, water and outdoor fittings.
"""

import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "assets" / "deckchair.glb"
OUT = ROOT / "public" / "models" / "deckchair-web.glb"

SCALE = 0.4  # source units to metres: 5.12 units becomes a 2.05 m lounger

# Object names in the source file.
BODY, ROOF, SLOPE, BACK = "Cube", "Cube.001", "Cube.002", "Cube.003"
SEAT, BACKREST, CANS = "Cube.004", "Cube.005", "Cylinder"

# Changes to the source design, in metres. In these, and wherever `at` is used,
# x runs from head to foot, y is up from the floor, and z points at the drawer side.
LIFT = 0.15                 # headroom added under the roof
HINGE_X = -0.26             # where the back folds
BACK_LENGTH = 0.69          # reaches the rear wall when it lies flat
CUSHION_HALF = 0.402        # leaves a rim on the base for the screens and buttons
SEAT_END = 1.004

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(SRC))
SOURCE = {o.name: o for o in bpy.context.scene.objects}


# ---------------------------------------------------------------- helpers

def material(name, color, rough=0.5, metal=0.0, alpha=1.0, emit=None):
    m = bpy.data.materials.new(name)
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    b.inputs["Alpha"].default_value = alpha
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = 1
    m.use_backface_culling = alpha == 1
    return m


# Finishes are refined in src/scene/materials.ts, which matches these names.
MAT = {
    "frame": material("Frame", (0.0091, 0.0103, 0.0130), 0.55),
    "fabric": material("Fabric", (0.022, 0.026, 0.032), 0.9),
    "slat": material("Slat", (0.8, 0.8, 0.8), 0.45),
    "liner": material("Fridge_Liner", (0.72, 0.76, 0.78), 0.4),
    "led": material("Fridge_LED", (1, 1, 1), 0.5, emit=(1, 1, 1)),
    "glass": material("Fridge_Glass", (0.6, 0.7, 0.72), 0.05, alpha=0.2),
    "can": material("Can_Red", (0.8, 0.014, 0.0), 0.32, 0.25),
    "lid": material("Can_Lid", (0.75, 0.76, 0.78), 0.3, 1.0),
    "alu": material("Aluminium", (0.75, 0.76, 0.78), 0.3, 1.0),
    "screen": material("Screen_Body", (0.006, 0.006, 0.007), 0.4),
    "display": material("Screen_Display", (0.0, 0.0, 0.0), 0.2),
    "slot": material("Slot", (0.001, 0.001, 0.001), 1.0),
    "front": material("Drawer_Front", (0.0091, 0.0103, 0.0130), 0.55),
    "teak": material("Teak", (0.36, 0.17, 0.065), 0.6),
    "rubber": material("Rubber", (0.012, 0.012, 0.013), 0.8),
    "red": material("Button_Red", (0.67, 0.012, 0.0), 0.4),
}


def new_object(name, bm, mats, parent=None, smooth=None):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for m in mats:
        mesh.materials.append(MAT[m])
    ob = bpy.data.objects.new(name, mesh)
    OUTPUT.objects.link(ob)
    if parent:
        ob.parent = parent
    if smooth is not None:
        for p in mesh.polygons:
            p.use_smooth = True
        mesh.set_sharp_from_angle(angle=math.radians(smooth))
    return ob


def empty(name, loc=(0, 0, 0), parent=None):
    ob = bpy.data.objects.new(name, None)
    ob.location = loc
    OUTPUT.objects.link(ob)
    ob.parent = parent
    return ob


def modify(ob, kind, **settings):
    mod = ob.modifiers.new(kind, kind)
    for k, v in settings.items():
        setattr(mod, k, v)
    return mod


def bevel(ob, width, segments=2, angle=30):
    """Round hard edges, keeping the large faces perfectly flat."""
    for p in ob.data.polygons:
        p.use_smooth = True
    modify(ob, "BEVEL", width=width, segments=segments, limit_method="ANGLE",
           angle_limit=math.radians(angle), use_clamp_overlap=True)
    modify(ob, "WEIGHTED_NORMAL", weight=100, keep_sharp=False)
    return ob


def add_box(bm, lo, hi, mat=0, matrix=None):
    size = Vector(hi) - Vector(lo)
    mid = (Vector(hi) + Vector(lo)) / 2
    m = Matrix.Translation(mid) @ Matrix.Diagonal((*size, 1))
    verts = bmesh.ops.create_cube(bm, size=1, matrix=(matrix or Matrix()) @ m)["verts"]
    for f in {f for v in verts for f in v.link_faces}:
        f.material_index = mat
    return verts


def add_cylinder(bm, a, b, r, r2=None, segments=16, mat=0):
    a, b = Vector(a), Vector(b)
    m = Matrix.Translation((a + b) / 2) @ (b - a).to_track_quat("Z", "Y").to_matrix().to_4x4()
    verts = bmesh.ops.create_cone(bm, cap_ends=True, segments=segments, radius1=r,
                                  radius2=r if r2 is None else r2,
                                  depth=(b - a).length, matrix=m)["verts"]
    for f in {f for v in verts for f in v.link_faces}:
        f.material_index = mat
    return verts


def shaded_bmesh():
    """A mesh with a vertex colour layer, which has to exist before its vertices do."""
    bm = bmesh.new()
    bm.verts.layers.float_color.new("Shade")
    return bm


def shade(bm, verts, value):
    """Bake how much light reaches these vertices, as a vertex colour."""
    layer = bm.verts.layers.float_color["Shade"]
    for v in verts:
        v[layer] = (value, value, value, 1)


def at(x, y, z):
    """Metres, as the site sees them, to source units."""
    return Vector((x / SCALE, -z / SCALE, y / SCALE + FLOOR))


def box(bm, lo, hi, mat=0):
    """A box between two corners given in metres."""
    a, b = at(*lo), at(*hi)
    return add_box(bm, [min(a[i], b[i]) for i in range(3)], [max(a[i], b[i]) for i in range(3)], mat)


def rod(bm, a, b, r, segments=16, mat=0, r2=None):
    return add_cylinder(bm, at(*a), at(*b), r / SCALE, None if r2 is None else r2 / SCALE, segments, mat)


def pivot(name, where, parent=None):
    """An empty to turn or slide parts around; build them in place, then `hang` them on it."""
    return empty(name, at(*where) - (parent.location if parent and parent is not root else Vector()), parent or root)


def hang(ob, *chain):
    ob.parent = chain[0]
    ob.location = ob.location - sum((e.location for e in chain), Vector())
    return ob


def world_bmesh(name):
    ob = SOURCE[name]
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.transform(ob.matrix_world)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    return bm


def world_points(name):
    ob = SOURCE[name]
    return [ob.matrix_world @ v.co for v in ob.data.vertices]


def bounds(points):
    points = list(points)
    return (Vector([min(p[i] for p in points) for i in range(3)]),
            Vector([max(p[i] for p in points) for i in range(3)]))


OUTPUT = bpy.data.collections.new("Web")
bpy.context.scene.collection.children.link(OUTPUT)
root = empty("Lounger")

# ------------------------------------------------ body: base, frame, backrest

body = world_bmesh(BODY)
body_lo, body_hi = bounds(v.co for v in body.verts)
FLOOR = body_lo.z
seat_lo, seat_hi = bounds(world_points(SEAT))
DECK = seat_lo.z  # top of the base

# The arm and screen are everything hanging from the front beam.
hanging = [f for f in body.faces
           if any(v.co.x > 0 and DECK + 0.5 < v.co.z < body_hi.z - 0.2 for v in f.verts)]
hang_pts = [v.co.copy() for v in {v for f in hanging for v in f.verts}]
bmesh.ops.delete(body, geom=hanging, context="FACES")
bmesh.ops.holes_fill(body, edges=[e for e in body.edges if e.is_boundary and e.verts[0].co.z > 2], sides=8)

raised = Vector((0, 0, LIFT / SCALE))
post_pts = [p + raised for p in hang_pts if p.x > body_hi.x * 0.342 and abs(p.y) < 0.2]
post_lo, post_hi = bounds(post_pts)
panel_pts = [p + raised for p in hang_pts if abs(p.y) > 0.5 and p.z < 2.7]
panel_lo, panel_hi = bounds(panel_pts)

# Only the arch is kept from the source; the base below it is a plain box.
SIDE = body_lo.y
bmesh.ops.bisect_plane(body, geom=body.verts[:] + body.edges[:] + body.faces[:], dist=1e-4,
                       plane_co=(0, 0, DECK + 0.02), plane_no=(0, 0, 1), clear_inner=True)
# The fixed backrest panel stands on its own, so it goes as one piece.
seen, panels = set(), []
for v in body.verts:
    if v in seen:
        continue
    island, todo = [], [v]
    seen.add(v)
    while todo:
        a = todo.pop()
        island.append(a)
        for e in a.link_edges:
            o = e.other_vert(a)
            if o not in seen:
                seen.add(o)
                todo.append(o)
    lo, hi = bounds(a.co for a in island)
    print("[model] arch part", [round(c, 2) for c in (*lo, *hi)], len(island))
    if hi.z < 2.1:
        panels += island
bmesh.ops.delete(body, geom=panels, context="VERTS")
for v in body.verts:
    if v.co.z > 2.1:
        v.co.z += LIFT / SCALE
    elif v.co.z < DECK + 0.03:
        v.co.z = DECK - 0.02
bmesh.ops.recalc_face_normals(body, faces=body.faces)
bmesh.ops.dissolve_limit(body, angle_limit=math.radians(1), verts=body.verts, edges=body.edges)
half_base = 0.4355
box(body, (-1.0228, 0, -half_base), (1.0228, (DECK - FLOOR) * SCALE, half_base))
bevel(new_object("Body", body, ["frame"], root), 0.014)
RIM = (DECK - FLOOR) * SCALE   # height of the base
BEAM = 1.299 + LIFT            # underside of the roof beams

print("[model] post", [round(c, 3) for c in (*post_lo, *post_hi)])
print("[model] panel", [round(c, 3) for c in (*panel_lo, *panel_hi)], "rim", round(RIM, 4))

# ------------------------------------------------------------- monitor mount

panel_front = sorted((p for p in panel_pts if p.y > 0), key=lambda p: p.z)
bottom = min(panel_front[:2], key=lambda p: p.x)
top = min(panel_front[2:], key=lambda p: p.x)
up = (top - bottom).normalized()
facing = Vector((-up.z, 0, up.x)).normalized()  # towards the sitter
back_pt = max(panel_front[:2], key=lambda p: p.x)
thick = abs((back_pt - bottom).dot(facing))
centre = (top + bottom) / 2
centre.y = 0
width = panel_hi.y - panel_lo.y
height = width * 9 / 16
side = up.cross(facing)
# Local axes: x = width, y = up, z = towards the sitter.
tilt = Matrix((side, up, facing)).transposed().to_4x4()
panel_m = Matrix.Translation(centre) @ tilt

# The arm turns on a hinge just under the front beam, so that it folds up against the roof.
post_lo_x = max(post_lo.x, 0.879)
post_mid = (post_lo_x + post_hi.x) / 2
arm = pivot("Arm", (post_mid * SCALE, BEAM - 0.045, 0))
mount = empty("Mount", parent=arm)
bm = bmesh.new()
wide = 0.021 / SCALE
add_box(bm, (post_mid - 0.011 / SCALE, -wide, post_lo.z), (post_mid + 0.011 / SCALE, wide, arm.location.z + 0.016 / SCALE))
plate_back = -thick - 0.03
hang(bevel(new_object("Mount_Arm", bm, ["frame"]), 0.01), mount, arm)
bm = bmesh.new()
for s_ in (-1, 1):
    box(bm, (post_mid * SCALE - 0.016, BEAM - 0.064, s_ * 0.024), (post_mid * SCALE + 0.016, BEAM + 0.004, s_ * 0.033))
bevel(new_object("Arm_Bracket", bm, ["frame"], root), 0.006)
bm = bmesh.new()
rod(bm, (post_mid * SCALE, BEAM - 0.045, -0.037), (post_mid * SCALE, BEAM - 0.045, 0.037), 0.009, 20)
new_object("Arm_Pin", bm, ["alu"], root, smooth=40)

bm = bmesh.new()
half = 0.05 / SCALE + 0.012  # 100 x 100 mm VESA pattern on a slightly larger plate
add_box(bm, (-half, -half, plate_back), (half, half, plate_back + 0.028), matrix=panel_m)
hang(bevel(new_object("Mount_Plate", bm, ["alu"]), 0.008), mount, arm)

bm = bmesh.new()
joint = panel_m @ Vector((0, 0, plate_back))
add_cylinder(bm, joint + Vector((0.09, 0, 0)), joint, 0.062, segments=24)
hole = 0.05 / SCALE - 0.012
for sx in (-1, 1):
    for sy in (-1, 1):
        p = Vector((sx * hole, sy * hole, plate_back + 0.02))
        add_cylinder(bm, panel_m @ p, panel_m @ (p + Vector((0, 0, 0.012))), 0.012, segments=12)
hang(new_object("Mount_Joint", bm, ["screen"], smooth=40), mount, arm)


def rounded_rect(w, h, r, steps=5):
    pts = []
    for cx, cy, a0 in ((w - r, h - r, 0), (r - w, h - r, 90), (r - w, r - h, 180), (w - r, r - h, 270)):
        for i in range(steps + 1):
            a = math.radians(a0 + 90 * i / steps)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


screen = empty("Screen", parent=arm)
bm = bmesh.new()
outline = rounded_rect(width / 2, height / 2, 0.03)
front = [bm.verts.new((x, y, 0)) for x, y in outline]
backv = [bm.verts.new((x, y, -thick)) for x, y in outline]
bm.faces.new(front)
bm.faces.new(reversed(backv))
for i in range(len(outline)):
    j = (i + 1) % len(outline)
    bm.faces.new((front[j], front[i], backv[i], backv[j]))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
bm.transform(panel_m)
hang(bevel(new_object("Screen_Body", bm, ["screen"]), 0.008), screen, arm)

bm = bmesh.new()
uv = bm.loops.layers.uv.new("UVMap")
bezel = 0.022
w, h = width / 2 - bezel, height / 2 - bezel
face = bm.faces.new([bm.verts.new((x, y, 0.002)) for x, y in rounded_rect(w, h, 0.014)])
for loop in face.loops:
    x, y, _ = loop.vert.co
    loop[uv].uv = (x / w / 2 + 0.5, y / h / 2 + 0.5)
bm.transform(panel_m)
hang(new_object("Screen_Display", bm, ["display"]), screen, arm)

# -------------------------------------------------------------------- fridge

# An insulated drawer beside the thigh, so that a drink is within reach. The body
# is not cut open: a dark panel behind the front stands in for the cavity.
fridge = empty("Fridge", parent=root)
FACE = half_base
DX0, DX1, DY0, DY1 = -0.045, 0.475, 0.092, 0.326
drawer = pivot("Drawer", ((DX0 + DX1) / 2, 0.2, FACE), fridge)

bm = bmesh.new()
box(bm, (DX0, DY0, FACE + 0.002), (DX1, DY1, FACE + 0.021))
hang(bevel(new_object("Drawer_Front", bm, ["front"]), 0.005), drawer)
bm = bmesh.new()
box(bm, (DX0 + 0.03, DY1 - 0.034, FACE + 0.021), (DX1 - 0.03, DY1 - 0.022, FACE + 0.036))
hang(bevel(new_object("Drawer_Handle", bm, ["alu"]), 0.004), drawer)

# The insulated box, open at the top: outer walls, inner walls and a lip between them.
bm = bmesh.new()
ox0, ox1, oz0, oz1 = DX0 + 0.012, DX1 - 0.012, FACE - 0.196, FACE + 0.004
ix0, ix1, iz0, iz1 = ox0 + 0.026, ox1 - 0.026, oz0 + 0.026, oz1 - 0.030
lip, low, sole = 0.204, 0.108, 0.128
def loop_at(x0, x1, z0, z1, y):
    return [bm.verts.new(at(*c)) for c in ((x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1))]
steps = [loop_at(ox0, ox1, oz0, oz1, low), loop_at(ox0, ox1, oz0, oz1, lip),
         loop_at(ix0, ix1, iz0, iz1, lip), loop_at(ix0, ix1, iz0, iz1, sole)]
for a, b in zip(steps, steps[1:]):
    for i in range(4):
        bm.faces.new((a[i], a[(i + 1) % 4], b[(i + 1) % 4], b[i]))
bm.faces.new(steps[0])
bm.faces.new(steps[-1])
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
hang(bevel(new_object("Drawer_Box", bm, ["liner"]), 0.006), drawer)

bm = bmesh.new()
box(bm, (DX0 + 0.008, DY0 + 0.008, FACE - 0.001), (DX1 - 0.008, DY1 - 0.008, FACE + 0.001))
new_object("Fridge_Cavity", bm, ["slot"], fridge)
bm = bmesh.new()
box(bm, (DX0 + 0.04, DY1 - 0.018, FACE), (DX1 - 0.04, DY1 - 0.012, FACE + 0.0018))
new_object("Fridge_LED", bm, ["led"], fridge)
empty("Fridge_Light", at((DX0 + DX1) / 2, 0.36, FACE + 0.10), fridge)

# The compressor breathes through a louvred grille further along the base.
bm = bmesh.new()
for i in range(7):
    y = 0.128 + i * 0.026
    box(bm, (0.585, y, FACE - 0.001), (0.845, y + 0.011, FACE + 0.0008))
new_object("Fridge_Vent", bm, ["slot"], fridge)
bm = bmesh.new()
for i in range(7):
    y = 0.128 + i * 0.026
    box(bm, (0.583, y + 0.011, FACE - 0.001), (0.847, y + 0.0145, FACE + 0.007))
bevel(new_object("Fridge_Louvres", bm, ["frame"], fridge), 0.0035)

# One modelled can, linked to every position in the source array.
can_pts = world_points(CANS)
can_lo, can_hi = bounds(can_pts)
upper = [p for p in can_pts if p.z > 0]
up_lo, up_hi = bounds(upper)
radius = (up_hi.z - up_lo.z) / 2
length = can_hi.y - can_lo.y
per_row = round((up_hi.x - up_lo.x) / (2 * radius))

R, L = radius * 0.97, length
MM = 0.001 / SCALE
SEG = 32
PANEL = 5.0 * MM  # how deep the flat of the lid sits below its rim
# From the middle of the lid outwards, then down the side to the far end:
# (radius, distance from the lid end, material, baked light)
profile = [
    (0.0, PANEL - 0.5 * MM, 1, 1.0), (R * 0.36, PANEL - 0.35 * MM, 1, 1.0), (R * 0.655, PANEL, 1, 0.92),
    (R * 0.685, PANEL + 0.6 * MM, 1, 0.66), (R * 0.705, PANEL + 2.4 * MM, 1, 0.30), (R * 0.735, PANEL + 2.6 * MM, 1, 0.26),
    (R * 0.765, PANEL + 1.2 * MM, 1, 0.42), (R * 0.808, 0.7 * MM, 1, 0.90), (R * 0.825, 0.0, 1, 1.0),
    (R * 0.855, 0.0, 1, 1.0), (R * 0.872, 0.8 * MM, 1, 1.0), (R * 0.868, 2.8 * MM, 1, 0.75), (R * 0.835, 3.8 * MM, 1, 0.35),
    (R * 0.84, 5.6 * MM, 0, 1.0), (R * 0.93, 13.0 * MM, 0, 1.0), (R * 0.985, 18.0 * MM, 0, 1.0), (R, 22.0 * MM, 0, 1.0),
    (R, L - 10 * MM, 0, 1.0), (R * 0.80, L, 1, 1.0), (0.0, L, 1, 1.0)]
bm = shaded_bmesh()


def ring(rx, rz, y, cz=0.0, light=1.0, count=SEG, power=2.0):
    """A closed loop parallel to the lid; a higher power squares it off."""
    loop = []
    for i in range(count):
        c, s_ = math.cos(2 * math.pi * i / count), math.sin(2 * math.pi * i / count)
        x = rx * math.copysign(abs(c) ** (2 / power), c)
        z = cz + rz * math.copysign(abs(s_) ** (2 / power), s_)
        loop.append(bm.verts.new((x, y, z)))
    shade(bm, loop, light)
    return loop


def skin(a, b, mat):
    """Faces between two loops, or between a loop and its centre point."""
    big = max(len(a), len(b))
    faces = []
    for i in range(big):
        k = (i + 1) % big
        vs = [a[0], b[i], b[k]] if len(a) == 1 else [a[i], a[k], b[0]] if len(b) == 1 else [a[i], a[k], b[k], b[i]]
        faces.append(bm.faces.new(vs))
        faces[-1].material_index = mat
    return faces


def point(y, z, light=1.0):
    v = bm.verts.new((0, y, z))
    shade(bm, [v], light)
    return [v]


loops = [point(d, 0, light) if r_ == 0 else ring(r_, r_, d, light=light) for r_, d, _, light in profile]
for k in range(len(profile) - 1):
    skin(loops[k], loops[k + 1], 0 if profile[k][2] == 0 and profile[k + 1][2] == 0 else 1)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)


def patch(steps, mat=1):
    """Relief laid on the lid: loops from the outside in, closed in the middle."""
    faces = []
    for a, b in zip(steps, steps[1:]):
        faces += skin(a, b, mat)
    # Everything on the lid looks out of the fridge.
    for f in faces:
        f.normal_update()
    if sum(f.normal.y * f.calc_area() for f in faces) > 0:
        bmesh.ops.reverse_faces(bm, faces=faces)


TOP = PANEL - 0.6 * MM  # just clear of the flat of the lid
# The pour opening: a pressed bead around a slightly sunken tongue.
mz = -R * 0.34
patch([ring(R * w, R * h, TOP - up * MM, mz, light, 24)
       for w, h, up, light in ((0.345, 0.265, 0.0, 0.95), (0.32, 0.24, 0.55, 1.0), (0.295, 0.215, 0.5, 0.9),
                               (0.27, 0.19, 0.08, 0.34), (0.22, 0.15, 0.05, 0.62))] + [point(TOP - 0.05 * MM, mz, 0.72)])
# The shadow under the ring-pull, fading out into the lid.
tz = R * 0.17
patch([ring(R * w, R * h, TOP - 0.12 * MM, tz, light, 24, 2.6)
       for w, h, light in ((0.33, 0.47, 0.95), (0.25, 0.39, 0.32))] + [point(TOP - 0.12 * MM, tz, 0.22)])
# The ring-pull: a plate with a finger hole, rounded over at both edges.
hz, low, high = tz + R * 0.12, TOP - 0.9 * MM, TOP - 2.3 * MM
tab = [ring(R * 0.225, R * 0.37, low, tz, 0.45, 24, 2.6), ring(R * 0.235, R * 0.38, (low + high) / 2, tz, 0.8, 24, 2.6),
       ring(R * 0.205, R * 0.35, high, tz, 1.0, 24, 2.6), ring(R * 0.150, R * 0.190, high, hz, 1.0, 24, 2.3),
       ring(R * 0.125, R * 0.165, high + 0.5 * MM, hz, 0.7, 24, 2.3), ring(R * 0.130, R * 0.170, low, hz, 0.3, 24, 2.3)]
patch(tab)
# The rivet that holds it.
patch([ring(R * w, R * w, high - up * MM, -R * 0.10, light, 12)
       for w, up, light in ((0.085, 0.0, 0.5), (0.075, 0.55, 0.95), (0.045, 0.75, 1.0))] + [point(high - 0.8 * MM, -R * 0.10)])
can = new_object("Can_01", bm, ["can", "lid"], smooth=42)


def stand(name, x, y, z, turn, *chain):
    """A can on its base, lid up, with the top at the given spot."""
    ob = can if name == "Can_01" else bpy.data.objects.new(name, can.data)
    if ob is not can:
        OUTPUT.objects.link(ob)
    ob.location = at(x, y, z)
    ob.rotation_euler = (-math.pi / 2, 0, turn)
    return hang(ob, *chain)


CAN = length * SCALE
gap_x = (ix1 - ix0) / per_row
n = 0
for row in range(2):
    for i in range(per_row):
        n += 1
        stand(f"Can_{n:02d}", ix0 + gap_x * (i + 0.5), sole + 0.002 + CAN, iz1 - 0.036 - row * 0.066,
              [0.3, -0.5, 1.1, -0.2, 0.7, -1.0, 0.1][(i + n) % 7], drawer)
print("[model] cans", n, "each", round(2 * R * SCALE, 4), "x", round(CAN, 4), "pitch", round(gap_x, 4))

# ------------------------------------------------------------------ cushions


def axis_samples(half, r, creases=(), step=0.2, edge=4):
    """Grid lines along one side: dense in the rounded edges and at the creases."""
    pts = {-half, half}
    pts |= {s * (half - r + r * i / edge) for s in (-1, 1) for i in range(edge + 1)}
    for c in creases:
        pts |= {c + s * d for s in (-1, 1) for d in (0, 0.014, 0.034, 0.066, 0.12)}
    lo, hi = -half + r, half - r
    marks = sorted(p for p in pts if lo - 1e-6 <= p <= hi + 1e-6)
    for a, b in zip(marks, marks[1:]):
        k = int((b - a) // step)
        pts |= {a + (b - a) * i / (k + 1) for i in range(1, k + 1)}
    out = []
    for p in sorted(pts):
        if not out or p - out[-1] > 1e-4:
            out.append(p)
    return out


def cushion(name, half_l, half_w, thickness, channels, matrix, uv_shift=0.0):
    """A channel-stitched outdoor cushion, replacing one whose creases self-intersect."""
    r, c = min(0.12, thickness * 0.42), thickness / 2
    creases = [-half_l + 2 * half_l * i / channels for i in range(1, channels)]
    xs = axis_samples(half_l, r, creases)
    ys = axis_samples(half_w, r, step=0.24)
    zs = axis_samples(c, r, step=0.1, edge=3)

    foot = 0.03  # tight radius underneath, so the cushion sits flush on its support

    def place(x, y, z):
        if z < 0:
            p = place(x, y, 0)
            side = Vector((x, y)) - Vector((max(-half_l + r, min(half_l - r, x)), max(-half_w + r, min(half_w - r, y))))
            side.normalize()
            t = max(0, (-z - (c - foot)) / foot)
            keep = 1 + z / c  # the stitching fades out towards the foot
            flat = plain(x, y)
            p.xy = flat + (p.xy - flat) * keep - side * foot * (1 - math.sqrt(max(0, 1 - t * t)))
            p.z = z
            return p
        q = Vector((max(-half_l + r, min(half_l - r, x)), max(-half_w + r, min(half_w - r, y)),
                    max(-c + r, min(c - r, z))))
        d = Vector((x, y, z)) - q
        nrm = d.normalized() if d.length > 1e-6 else Vector((0, 0, 1))
        p = q + nrm * r
        near = min((abs(x - k) for k in creases), default=9)
        t = 0.6 + 0.4 * min(1, z / c)
        fade = t * t * (3 - 2 * t)  # stitching softens down the sides
        crease = 0.052 * math.exp(-near / 0.05) + 0.016 * math.exp(-((near / 0.16) ** 2))
        crown = 0.020 * (1 - (y / half_w) ** 2) * (1 if z > 0 else 0)
        ripple = 0.004 * math.sin(x * 5.3 + y * 2.1) * math.sin(y * 3.7 - x * 1.3)
        return p + nrm * (fade * (crown + ripple - crease))

    def plain(x, y):
        """The outline of the cushion in plan, before any stitching."""
        q = Vector((max(-half_l + r, min(half_l - r, x)), max(-half_w + r, min(half_w - r, y))))
        d = Vector((x, y)) - q
        return q + (d.normalized() * r if d.length > 1e-6 else d)

    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")

    def grid(us, vs, pos, tex):
        rows = [[(bm.verts.new(place(*pos(a, b))), tex(a, b)) for b in vs] for a in us]
        for i in range(len(us) - 1):
            for j in range(len(vs) - 1):
                quad = [rows[i][j], rows[i + 1][j], rows[i + 1][j + 1], rows[i][j + 1]]
                f = bm.faces.new([q[0] for q in quad])
                for loop, q in zip(f.loops, quad):
                    loop[uv].uv = (q[1][0] * SCALE + uv_shift, q[1][1] * SCALE)

    # UVs are in metres and run continuously over the edges.
    grid(xs, ys, lambda a, b: (a, b, c), lambda a, b: (a, b))
    for s in (-1, 1):
        grid(xs, zs, lambda a, b: (a, s * half_w, b), lambda a, b: (a, s * (half_w + c - b)))
        grid(ys, zs, lambda a, b: (s * half_l, a, b), lambda a, b: (s * (half_l + c - b), a))

    # Piping along the top edge, following the stitched outline.
    path = ([place(x, -half_w, c) for x in xs] + [place(half_l, y, c) for y in ys[1:]]
            + [place(x, half_w, c) for x in reversed(xs[:-1])] + [place(-half_l, y, c) for y in reversed(ys[1:-1])])
    path = [p for i, p in enumerate(path) if (p - path[i - 1]).length > 1e-3]
    pr, sides, dist, tube = 0.0125, 7, 0.0, []
    for i, p in enumerate(path):
        tan = (path[(i + 1) % len(path)] - path[i - 1]).normalized()
        out = Vector((p.x / half_l if abs(p.x) > half_l - r else 0, p.y / half_w if abs(p.y) > half_w - r else 0, 0.8))
        n1 = (out - tan * out.dot(tan)).normalized()
        n2 = tan.cross(n1)
        tube.append(([bm.verts.new(p + (n1 * math.cos(2 * math.pi * k / sides) + n2 * math.sin(2 * math.pi * k / sides)) * pr)
                      for k in range(sides)], dist))
        dist += (path[(i + 1) % len(path)] - p).length
    for i in range(len(tube)):
        (a, da), (b, db) = tube[i], tube[(i + 1) % len(tube)]
        db = db if i + 1 < len(tube) else dist
        for k in range(sides):
            m = (k + 1) % sides
            f = bm.faces.new((a[k], b[k], b[m], a[m]))
            for loop, (u, v) in zip(f.loops, ((da, k), (db, k), (db, k + 1), (da, k + 1))):
                # Five metres off the cloth, where the heat shader never glows.
                loop[uv].uv = (u * SCALE, v * 0.004 + 5)

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if sum(f.normal.z * f.calc_area() for f in bm.faces) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.transform(matrix)
    return new_object(name, bm, ["fabric"], root, smooth=180)


def metres(v):
    return v / SCALE


seat_t = (seat_hi.z - seat_lo.z) * 0.94
cushion("Cushion_Seat", metres(SEAT_END - HINGE_X - 0.004) / 2, metres(CUSHION_HALF), seat_t, 5,
        Matrix.Translation(at((SEAT_END + HINGE_X + 0.004) / 2, RIM, 0) + Vector((0, 0, seat_t / 2))))

# The back is modelled lying flat behind its hinge; the site turns it up.
back = pivot("Back", (HINGE_X, RIM + 0.004, 0))
back["length"] = BACK_LENGTH
PANEL_T = 0.018
bm = bmesh.new()
box(bm, (HINGE_X - BACK_LENGTH + 0.012, RIM + 0.002, -0.372), (HINGE_X - 0.01, RIM + PANEL_T, 0.372))
hang(bevel(new_object("Back_Panel", bm, ["frame"]), 0.008), back)
back_t = seat_t - metres(PANEL_T)
hang(cushion("Cushion_Back", metres(BACK_LENGTH - 0.004) / 2, metres(0.382), back_t, 3,
             Matrix.Translation(at(HINGE_X - BACK_LENGTH / 2 - 0.002, RIM + PANEL_T, 0) + Vector((0, 0, back_t / 2)))), back)
# A pillow that slides up to carry the head; its cloth coordinates sit off the heating.
rest = pivot("Headrest", (HINGE_X - BACK_LENGTH + 0.1, RIM + 0.124, 0), back)
hang(cushion("Cushion_Head", metres(0.088), metres(0.245), metres(0.066), 1,
             Matrix.Translation(at(HINGE_X - BACK_LENGTH + 0.1, RIM + 0.124 + 0.027, 0)), uv_shift=5.0), rest, back)

# ------------------------------------------------------------------ side tray

# Folds down from the base beside the elbow: teak slats in a metal rim, with a
# cup ring, a charging pad and a magnetic dock for the remote.
TX0, TX1, TY, TZ0, TZ1 = -0.545, -0.095, 0.408, half_base + 0.006, half_base + 0.262
tray = pivot("Tray", ((TX0 + TX1) / 2, TY - 0.008, half_base + 0.008))
cup_x, cup_z, cup_r = -0.160, (TZ0 + TZ1) / 2, 0.0365
bm = bmesh.new()
rim_w = 0.011
for lo, hi in (((TX0, TY - 0.018, TZ0), (TX1, TY + 0.003, TZ0 + rim_w)), ((TX0, TY - 0.018, TZ1 - rim_w), (TX1, TY + 0.003, TZ1)),
               ((TX0, TY - 0.018, TZ0 + rim_w), (TX0 + rim_w, TY + 0.003, TZ1 - rim_w)),
               ((TX1 - rim_w, TY - 0.018, TZ0 + rim_w), (TX1, TY + 0.003, TZ1 - rim_w)),
               ((TX0 + 0.004, TY - 0.018, TZ0 + 0.004), (TX1 - 0.004, TY - 0.0135, TZ1 - 0.004))):
    box(bm, lo, hi)
hang(bevel(new_object("Tray_Frame", bm, ["frame"]), 0.006), tray)
bm = bmesh.new()
planks, gap_z = 6, 0.0035
step_z = (TZ1 - TZ0 - 2 * rim_w - 0.002) / planks
for i in range(planks):
    z0 = TZ0 + rim_w + 0.001 + i * step_z
    box(bm, (TX0 + rim_w + 0.001, TY - 0.012, z0 + gap_z / 2), (TX1 - rim_w - 0.001, TY, z0 + step_z - gap_z / 2))
hang(bevel(new_object("Tray_Teak", bm, ["teak"]), 0.0035), tray)
bm = bmesh.new()
DOCK = (-0.415, TY, TZ0 + 0.190)
box(bm, (DOCK[0] - 0.088, TY - 0.002, DOCK[2] - 0.032), (DOCK[0] + 0.088, TY + 0.002, DOCK[2] + 0.032))
rod(bm, (DOCK[0], TY - 0.002, TZ0 + 0.078), (DOCK[0], TY + 0.002, TZ0 + 0.078), 0.043, 40)
hang(bevel(new_object("Tray_Pads", bm, ["rubber"]), 0.004), tray)
bm = bmesh.new()
ring_pts = [(cup_r, 0.0), (cup_r + 0.006, 0.0), (cup_r + 0.006, 0.006), (cup_r, 0.006)]
loops = [[bm.verts.new(at(cup_x + r_ * math.cos(2 * math.pi * k / 40), TY + h_, cup_z + r_ * math.sin(2 * math.pi * k / 40)))
          for k in range(40)] for r_, h_ in ring_pts]
for a, b in zip(loops, loops[1:] + loops[:1]):
    for k in range(40):
        bm.faces.new((a[k], a[(k + 1) % 40], b[(k + 1) % 40], b[k]))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
hang(bevel(new_object("Tray_Ring", bm, ["alu"]), 0.0035), tray)
items = pivot("Tray_Items", (DOCK[0], TY, TZ0 + 0.078), tray)
stand("Tray_Can", cup_x, TY + 0.001 + CAN, cup_z, -0.9, items, tray)
bm = bmesh.new()
box(bm, (DOCK[0] - 0.074, TY + 0.0025, TZ0 + 0.042), (DOCK[0] + 0.074, TY + 0.0105, TZ0 + 0.114))
hang(bevel(new_object("Tray_Phone", bm, ["screen"]), 0.006), items, tray)
hang(empty("Tray_Dock", at(DOCK[0], TY + 0.002, DOCK[2]), tray), tray)
bm = bmesh.new()
for x in (TX0 + 0.05, TX1 - 0.05):
    rod(bm, (x - 0.02, TY - 0.008, half_base + 0.008), (x + 0.02, TY - 0.008, half_base + 0.008), 0.0065)
    box(bm, (x - 0.018, RIM - 0.05, half_base - 0.001), (x + 0.018, TY - 0.004, half_base + 0.004))
new_object("Tray_Hinge", bm, ["alu"], root, smooth=40)

# ------------------------------------------------- buttons and outdoor fittings

# Four buttons on the rim, for when the remote is out of reach.
bm = bmesh.new()
box(bm, (-0.008, RIM - 0.002, 0.4075), (0.148, RIM + 0.004, 0.4305))
bevel(new_object("Keypad", bm, ["rubber"], root), 0.005)
bm = bmesh.new()
for i in range(4):
    x = 0.016 + i * 0.036
    rod(bm, (x, RIM + 0.003, 0.419), (x, RIM + 0.0075, 0.419), 0.0082, 20, mat=int(i == 3))
new_object("Keypad_Buttons", bm, ["alu", "red"], root, smooth=40)

# Wheels at the head end, a grip at the foot end, and eyes to tie the chair down.
bm = bmesh.new()
for s_ in (-1, 1):
    rod(bm, (-1.002, 0.052, s_ * 0.300), (-1.002, 0.052, s_ * 0.345), 0.05, 32)
new_object("Wheels", bm, ["rubber"], root, smooth=40)
bm = bmesh.new()
for s_ in (-1, 1):
    rod(bm, (-1.002, 0.052, s_ * 0.298), (-1.002, 0.052, s_ * 0.347), 0.022, 24)
    for x in (-0.93, 0.93):
        y, z = 0.045, s_ * (half_base + 0.001)
        rod(bm, (x, y, z), (x, y, z + s_ * 0.004), 0.017, 24)
        pts = [(x + 0.011 * math.cos(a), y + 0.011 * math.sin(a), z + s_ * 0.008) for a in [2 * math.pi * k / 10 for k in range(10)]]
        for a, b in zip(pts, pts[1:] + pts[:1]):
            rod(bm, a, b, 0.0032, 8)
new_object("Fittings", bm, ["alu"], root, smooth=50)
bm = bmesh.new()
box(bm, (1.0215, 0.262, -0.085), (1.0238, 0.292, 0.085))
new_object("Grip", bm, ["slot"], root)

# 24 volts come in by cable, from a socket set in the ground well clear of the water.
bm = bmesh.new()
way = [Vector(p) for p in ((-1.018, 0.085, -0.20), (-1.055, 0.085, -0.20), (-1.085, 0.060, -0.205), (-1.10, 0.020, -0.215),
                           (-1.15, 0.005, -0.24), (-1.28, 0.005, -0.32), (-1.40, 0.005, -0.47), (-1.47, 0.005, -0.62), (-1.50, 0.008, -0.70))]
curve = []
for i in range(len(way) - 1):
    p0, p1, p2, p3 = way[max(i - 1, 0)], way[i], way[i + 1], way[min(i + 2, len(way) - 1)]
    for k in range(5):
        t = k / 5
        curve.append(0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t ** 3))
curve.append(way[-1])
tube = []
for i, p in enumerate(curve):
    d = (curve[min(i + 1, len(curve) - 1)] - curve[max(i - 1, 0)]).normalized()
    n1 = d.cross(Vector((0.1, 1, 0.1))).normalized()
    n2 = d.cross(n1)
    tube.append([bm.verts.new(at(*(p + (n1 * math.cos(k * math.pi / 4) + n2 * math.sin(k * math.pi / 4)) * 0.0045))) for k in range(8)])
for a, b in zip(tube, tube[1:]):
    for k in range(8):
        bm.faces.new((a[k], a[(k + 1) % 8], b[(k + 1) % 8], b[k]))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
rod(bm, (-1.018, 0.085, -0.20), (-1.036, 0.085, -0.20), 0.012, 16)
new_object("Power_Cable", bm, ["rubber"], root, smooth=50)
bm = bmesh.new()
rod(bm, (-1.52, 0.0, -0.76), (-1.52, 0.012, -0.76), 0.075, 48)
bevel(new_object("Power_Socket", bm, ["alu"], root), 0.005)

# A cup anemometer on the far rear corner, which tells the shades when to roll up.
WIND = (-0.50, BEAM + 0.078, -0.412)
bm = bmesh.new()
rod(bm, (WIND[0], WIND[1] - 0.012, WIND[2]), (WIND[0], WIND[1] + 0.045, WIND[2]), 0.004, 12)
rod(bm, (WIND[0], WIND[1] - 0.012, WIND[2]), (WIND[0], WIND[1] + 0.008, WIND[2]), 0.011, 16)
new_object("Wind_Mast", bm, ["rubber"], root, smooth=40)
wind = pivot("Wind", (WIND[0], WIND[1] + 0.045, WIND[2]))
bm = bmesh.new()
for k in range(3):
    a = 2 * math.pi * k / 3
    c_, s_ = math.cos(a), math.sin(a)
    o = Vector((WIND[0], WIND[1] + 0.045, WIND[2]))
    tip = o + Vector((c_, 0, s_)) * 0.036
    rod(bm, o, tip, 0.0018, 6)
    rod(bm, tip - Vector((-s_, 0, c_)) * 0.008, tip + Vector((-s_, 0, c_)) * 0.008, 0.0125, 14, r2=0.004)
rod(bm, (o.x, o.y - 0.004, o.z), (o.x, o.y + 0.005, o.z), 0.006, 12)
hang(new_object("Wind_Cups", bm, ["rubber"], smooth=40), wind)

# ---------------------------------------------------------------- side screens

# The cloth is drawn by the site; these are the openings it has to fill.
sides = empty("Sides", parent=root)
sides["front"], sides["rear"], sides["top"], sides["hem"] = 0.376, -0.612, BEAM, 0.512
sides["rim"], sides["z"] = RIM, 0.418
sides["quarter"] = [-0.957, RIM, -0.612, RIM, -0.612, BEAM + 0.004, -0.957, 1.060 + LIFT]

# ------------------------------------------------------------- roller shutter

# The three fixed panels become one slat plus the path it runs along.
slat_src = SOURCE[ROOF]
sc = slat_src.matrix_world.to_scale()
half_chord, half_thick, half_len = abs(sc.x), abs(sc.z), abs(sc.y)
# Each slat is bowed on both faces and tapers to a joint, like a real roller
# shutter, so light falls off across it. The joints are baked darker.
bow = [i / 5 for i in range(-5, 6)]
prof = [(x, 0.95 - 0.72 * x * x) for x in bow] + [(x, -0.95 + 0.72 * x * x) for x in reversed(bow)]
bm = shaded_bmesh()
ends = [[bm.verts.new((x * half_chord * 0.995, y * half_len, z * half_thick)) for x, z in prof] for y in (-1, 1)]
for end in ends:
    for v, (x, _) in zip(end, prof):
        shade(bm, [v], 1 - 0.62 * abs(x) ** 5)
for i in range(len(prof)):
    j = (i + 1) % len(prof)
    bm.faces.new((ends[0][i], ends[0][j], ends[1][j], ends[1][i]))
bm.faces.new(ends[0])
bm.faces.new(ends[1])
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
new_object("Slat", bm, ["slat"], root, smooth=40)


def segment(name):
    ob = SOURCE[name]
    xs = [v.co.x for v in ob.data.vertices]
    a = ob.matrix_world @ Vector((min(xs), 0, 0))
    b = ob.matrix_world @ Vector((max(xs), 0, 0))
    return Vector((a.x, a.z)), Vector((b.x, b.z))


def cross(p, q):
    (a, b), (c_, d) = p, q
    r, s = b - a, d - c_
    t = ((c_ - a).x * s.y - (c_ - a).y * s.x) / (r.x * s.y - r.y * s.x)
    return a + r * t


roof, slope, rear = segment(ROOF), segment(SLOPE), segment(BACK)
front_pt = max(roof, key=lambda p: p.x)
up_ = Vector((0, LIFT / SCALE))
path = [Vector((rear[0].x, DECK)), cross(rear, slope) + up_, cross(slope, roof) + up_, front_pt + up_]
rail = empty("Rail", parent=root)
rail["points"] = [c for p in path for c in (p.x * SCALE, (p.y - FLOOR) * SCALE)]
rail["pitch"] = 2 * half_chord * SCALE
print("[model] rail", [round(c, 3) for c in rail["points"]], "pitch", round(rail["pitch"], 4))

bm = bmesh.new()
add_box(bm, (rear[0].x - half_thick - 0.012, -0.969, DECK - 0.01), (rear[0].x + half_thick + 0.012, 0.969, DECK + 0.0025))
new_object("Shutter_Slot", bm, ["slot"], root)

# -------------------------------------------------------------------- misting

mist = empty("Mist", parent=root)
# Along the outer edges of the beams, clear of the screen and of the sitter's face.
beam_z = at(0, BEAM, 0).z
outer = 0.4355 / SCALE
bm = bmesh.new()
for s in (-1, 1):
    add_cylinder(bm, (-1.42, s * (outer + 0.008), beam_z + 0.05), (0.90, s * (outer + 0.008), beam_z + 0.05), 0.011, segments=8)
new_object("Mist_Line", bm, ["alu"], mist, smooth=60)
bm = bmesh.new()
add_cylinder(bm, (0, 0, 0.012), (0, 0, -0.030), 0.026, segments=16)
add_cylinder(bm, (0, 0, -0.030), (0, 0, -0.052), 0.022, 0.012, segments=16)
nozzle = new_object("Nozzle_1", bm, ["alu"], mist, smooth=40)
for i, (x, s) in enumerate((x, s) for x in (-1.15, -0.25, 0.65) for s in (-1, 1)):
    ob = nozzle if i == 0 else bpy.data.objects.new(f"Nozzle_{i + 1}", nozzle.data)
    if i:
        OUTPUT.objects.link(ob)
        ob.parent = mist
    ob.location = (x, s * (outer + 0.014), beam_z + 0.036)
    ob.rotation_euler = (s * math.radians(28), 0, 0)
# The tank is filled from the side and drains itself after use.
bm = bmesh.new()
rod(bm, (-0.80, 0.262, half_base - 0.001), (-0.80, 0.262, half_base + 0.007), 0.030, 40)
rod(bm, (-0.80, 0.262, half_base + 0.007), (-0.80, 0.262, half_base + 0.0095), 0.024, 40)
box(bm, (-0.816, 0.2585, half_base + 0.0095), (-0.784, 0.2655, half_base + 0.016))
new_object("Water_Cap", bm, ["alu"], mist, smooth=40)

# -------------------------------------------------------------------- export

for ob in SOURCE.values():
    bpy.data.objects.remove(ob)
root.scale = (SCALE,) * 3
root.location = (0, 0, -FLOOR * SCALE)
bpy.context.view_layer.update()

OUT.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(OUT), export_format="GLB", export_apply=True, export_extras=True,
                          export_yup=True, export_animations=False,
                          # By name: anything else also writes a blank layer, which three.js would read first.
                          export_vertex_color="NAME", export_vertex_color_name="Shade", export_all_vertex_colors=False)
deps = bpy.context.evaluated_depsgraph_get()
tris = {o.name: sum(len(p.vertices) - 2 for p in o.evaluated_get(deps).data.polygons)
        for o in OUTPUT.objects if o.type == "MESH"}
print("[model] triangles", sum(tris.values()), tris)
print("[model] wrote", OUT.relative_to(ROOT), OUT.stat().st_size, "bytes")
