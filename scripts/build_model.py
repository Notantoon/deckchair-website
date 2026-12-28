"""Build the web version of the lounger from the original Blender export.

    npm run model
    (blender -b --factory-startup --python scripts/build_model.py)

Reads   assets/deckchair.glb            never written to
Writes  public/models/deckchair-web.glb

Dimensions are measured from the source file, so a re-export with the same
object names can go straight through. The output is in metres, with the floor
at zero, and every optional part is its own node.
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

post_pts = [p for p in hang_pts if p.x > body_hi.x * 0.342 and abs(p.y) < 0.2]
post_lo, post_hi = bounds(post_pts)
panel_pts = [p for p in hang_pts if abs(p.y) > 0.5 and p.z < 2.7]
panel_lo, panel_hi = bounds(panel_pts)

# The fridge trim floats a few millimetres proud with an open back: seat it.
for v in body.verts:
    if v.co.y < -1.0935:
        v.co.y = -1.089
bmesh.ops.remove_doubles(body, verts=body.verts, dist=1e-4)

SIDE = min(v.co.y for v in body.verts)
body.verts.index_update()
# Niche = faces recessed behind the side panel, near the foot end.
niche_faces = [f for f in body.faces
               if all(1.0 < v.co.x < 2.45 and abs(v.co.z) < 0.4 and v.co.y < -0.3 for v in f.verts)
               and not all(abs(v.co.y - SIDE) < 1e-3 and (abs(v.co.z) > 0.363) for v in f.verts)]
niche_faces = [f for f in niche_faces if not (abs(f.normal.y) > 0.9 and abs(f.calc_center_median().y - SIDE) < 1e-3
                                              and f.calc_area() > 0.2)]
niche_lo, niche_hi = bounds(v.co for f in niche_faces for v in f.verts)
shelf_z = sorted({round(v.co.z, 3) for f in niche_faces for v in f.verts if abs(v.co.z) < 0.2})

niche = bmesh.new()
remap = {}
for f in niche_faces:
    for v in f.verts:
        if v.index not in remap:
            remap[v.index] = niche.verts.new(v.co)
    niche.faces.new([remap[v.index] for v in f.verts])
bmesh.ops.delete(body, geom=niche_faces, context="FACES")
bmesh.ops.recalc_face_normals(body, faces=body.faces)
bmesh.ops.dissolve_limit(body, angle_limit=math.radians(1), verts=body.verts, edges=body.edges)
# Corners of the backrest panel, kept so the cushion can be seated on it.
support_pts = [v.co.copy() for v in body.verts if -2.45 < v.co.x < -1.0 and DECK + 0.05 < v.co.z < 1.9 and v.co.x > -2.38]


def support_height(normal):
    return max(p.dot(normal) for p in support_pts)


bevel(new_object("Body", body, ["frame"], root), 0.014)

print("[model] niche", [round(c, 3) for c in (*niche_lo, *niche_hi)], "shelf", shelf_z, "faces", len(niche_faces))
print("[model] post", [round(c, 3) for c in (*post_lo, *post_hi)])
print("[model] panel", [round(c, 3) for c in (*panel_lo, *panel_hi)])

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

mount = empty("Mount", parent=root)
bm = bmesh.new()
post_lo_x = max(post_lo.x, 0.879)
add_box(bm, (post_lo_x, post_lo.y, post_lo.z), (post_hi.x, post_hi.y, post_hi.z + 0.012))
plate_back = -thick - 0.03
bevel(new_object("Mount_Arm", bm, ["frame"], mount), 0.012)

bm = bmesh.new()
half = 0.05 / SCALE + 0.012  # 100 x 100 mm VESA pattern on a slightly larger plate
add_box(bm, (-half, -half, plate_back), (half, half, plate_back + 0.028), matrix=panel_m)
bevel(new_object("Mount_Plate", bm, ["alu"], mount), 0.008)

bm = bmesh.new()
joint = panel_m @ Vector((0, 0, plate_back))
add_cylinder(bm, joint + Vector((0.09, 0, 0)), joint, 0.062, segments=24)
hole = 0.05 / SCALE - 0.012
for sx in (-1, 1):
    for sy in (-1, 1):
        p = Vector((sx * hole, sy * hole, plate_back + 0.02))
        add_cylinder(bm, panel_m @ p, panel_m @ (p + Vector((0, 0, 0.012))), 0.012, segments=12)
new_object("Mount_Joint", bm, ["screen"], mount, smooth=40)


def rounded_rect(w, h, r, steps=5):
    pts = []
    for cx, cy, a0 in ((w - r, h - r, 0), (r - w, h - r, 90), (r - w, r - h, 180), (w - r, r - h, 270)):
        for i in range(steps + 1):
            a = math.radians(a0 + 90 * i / steps)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


screen = empty("Screen", parent=root)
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
bevel(new_object("Screen_Body", bm, ["screen"], screen), 0.008)

bm = bmesh.new()
uv = bm.loops.layers.uv.new("UVMap")
bezel = 0.022
w, h = width / 2 - bezel, height / 2 - bezel
face = bm.faces.new([bm.verts.new((x, y, 0.002)) for x, y in rounded_rect(w, h, 0.014)])
for loop in face.loops:
    x, y, _ = loop.vert.co
    loop[uv].uv = (x / w / 2 + 0.5, y / h / 2 + 0.5)
bm.transform(panel_m)
new_object("Screen_Display", bm, ["display"], screen)

# -------------------------------------------------------------------- fridge

fridge = empty("Fridge", parent=root)
bmesh.ops.recalc_face_normals(niche, faces=niche.faces)
mid = (niche_lo + niche_hi) / 2
niche.faces.ensure_lookup_table()
back_face = max(niche.faces, key=lambda f: f.calc_center_median().y)
if back_face.normal.y > 0:  # the niche must face its opening
    bmesh.ops.reverse_faces(niche, faces=niche.faces)
new_object("Fridge_Liner", niche, ["liner"], fridge)

bm = bmesh.new()
for z in (niche_hi.z, shelf_z[0]):
    add_box(bm, (niche_lo.x + 0.06, SIDE + 0.03, z - 0.016), (niche_hi.x - 0.06, SIDE + 0.055, z - 0.002))
new_object("Fridge_LED", bm, ["led"], fridge)

margin = 0.05
door_lo = Vector((niche_lo.x - margin, 0, niche_lo.z - margin + 0.01))
door_hi = Vector((niche_hi.x + margin, 0, niche_hi.z + margin - 0.01))
# Hinged on the foot side, so it opens away from whoever is reaching in.
hinge = Vector((door_hi.x, SIDE - 0.004, 0))
door = empty("Fridge_Door", hinge, fridge)
dw, depth, bar = door_hi.x - door_lo.x, 0.04, 0.062

bm = bmesh.new()
outer = [(-dw, door_lo.z), (0, door_lo.z), (0, door_hi.z), (-dw, door_hi.z)]
inner = [(-dw + bar, door_lo.z + bar), (-bar, door_lo.z + bar), (-bar, door_hi.z - bar), (-dw + bar, door_hi.z - bar)]
rings = [[bm.verts.new((x, y, z)) for x, z in ring] for y in (0, -depth) for ring in (outer, inner)]
for i in range(4):
    j = (i + 1) % 4
    o0, i0, o1, i1 = rings
    for quad in ((o1[i], o1[j], i1[j], i1[i]), (o0[j], o0[i], i0[i], i0[j]),
                 (o0[i], o0[j], o1[j], o1[i]), (i0[j], i0[i], i1[i], i1[j])):
        bm.faces.new(quad)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
bevel(new_object("Fridge_Door_Frame", bm, ["frame"], door), 0.008)

bm = bmesh.new()
add_box(bm, (-dw + bar, -depth * 0.62, door_lo.z + bar), (-bar, -depth * 0.38, door_hi.z - bar))
new_object("Fridge_Glass", bm, ["glass"], door)

bm = bmesh.new()
add_box(bm, (-dw + 0.018, -depth - 0.034, -0.17), (-dw + 0.040, -depth - 0.012, 0.17))
for z in (-0.13, 0.13):
    add_box(bm, (-dw + 0.022, -depth - 0.014, z - 0.01), (-dw + 0.036, -depth + 0.002, z + 0.01))
bevel(new_object("Fridge_Handle", bm, ["alu"], door), 0.005)

empty("Fridge_Light", (mid.x, SIDE + 0.12, mid.z + 0.05), fridge)

bm = bmesh.new()
add_box(bm, (door_lo.x, SIDE - 0.018, door_lo.z), (door_hi.x, SIDE - 0.001, door_hi.z))
bevel(new_object("Fridge_Cover", bm, ["frame"], root), 0.006)

# One modelled can, linked to every position in the source array.
can_pts = world_points(CANS)
can_lo, can_hi = bounds(can_pts)
upper = [p for p in can_pts if p.z > 0]
up_lo, up_hi = bounds(upper)
low_lo, low_hi = bounds(p for p in can_pts if p.z < 0)
radius = (up_hi.z - up_lo.z) / 2
length = can_hi.y - can_lo.y
per_row = round((up_hi.x - up_lo.x) / (2 * radius))
pitch = (up_hi.x - up_lo.x - 2 * radius) / max(per_row - 1, 1)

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
can = new_object("Can_01", bm, ["can", "lid"], fridge, smooth=42)
n = 0
for lo, hi in ((up_lo, up_hi), (low_lo, low_hi)):
    for i in range(per_row):
        n += 1
        ob = can if n == 1 else bpy.data.objects.new(f"Can_{n:02d}", can.data)
        if n > 1:
            OUTPUT.objects.link(ob)
            ob.parent = fridge
        ob.location = (lo.x + radius + i * pitch, can_lo.y, (lo.z + hi.z) / 2)
        ob.rotation_euler = (0, [0.3, -0.5, 1.1, -0.2, 0.7, -1.0, 0.1][(i + n) % 7], 0)
print("[model] cans", n)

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


def cushion(name, half_l, half_w, thickness, channels, matrix):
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
                    loop[uv].uv = (q[1][0] * SCALE, q[1][1] * SCALE)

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


size = seat_hi - seat_lo
seat_t = size.z * 0.94
cushion("Cushion_Seat", size.x / 2, size.y / 2, seat_t, 5,
        Matrix.Translation(((seat_lo.x + seat_hi.x) / 2, 0, seat_lo.z + seat_t / 2)))

src = SOURCE[BACKREST].matrix_world
local = [v.co for v in SOURCE[BACKREST].data.vertices]
b_lo, b_hi = bounds(local)
scale = src.to_scale()
axes = [src.to_3x3().col[i].normalized() for i in range(3)]
b_size = [(b_hi[i] - b_lo[i]) * abs(scale[i]) for i in range(3)]
centre_b = src @ ((b_lo + b_hi) / 2)
normal = axes[2] if axes[2].z > 0 else -axes[2]
along = axes[0]
frame_b = Matrix((along, normal.cross(along), normal)).transposed().to_4x4()
back_t = b_size[2] * 0.94
# Rest it on the support panel: the source leaves a visible gap behind it.
gap = (centre_b - normal * back_t / 2).dot(normal) - support_height(normal)
cushion("Cushion_Back", b_size[0] / 2, b_size[1] / 2, back_t, 3,
        Matrix.Translation(centre_b - normal * (gap - 0.004)) @ frame_b)
print("[model] closed backrest gap of", round(gap * SCALE * 1000, 1), "mm")
print("[model] backrest angle", round(math.degrees(math.asin(abs(along.z))), 1))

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


roof, slope, back = segment(ROOF), segment(SLOPE), segment(BACK)
front_pt = max(roof, key=lambda p: p.x)
path = [Vector((back[0].x, DECK)), cross(back, slope), cross(slope, roof), front_pt]
rail = empty("Rail", parent=root)
rail["points"] = [c for p in path for c in (p.x * SCALE, (p.y - FLOOR) * SCALE)]
rail["pitch"] = 2 * half_chord * SCALE
print("[model] rail", [round(c, 3) for c in rail["points"]], "pitch", round(rail["pitch"], 4))

bm = bmesh.new()
add_box(bm, (back[0].x - half_thick - 0.012, -0.969, DECK - 0.01), (back[0].x + half_thick + 0.012, 0.969, DECK + 0.0025))
new_object("Shutter_Slot", bm, ["slot"], root)

# -------------------------------------------------------------------- misting

mist = empty("Mist", parent=root)
beam_y = (0.969 + 1.089) / 2
beam_z = 2.8435  # underside of the roof beams
bm = bmesh.new()
for s in (-1, 1):
    add_cylinder(bm, (-1.42, s * 0.955, beam_z + 0.03), (0.90, s * 0.955, beam_z + 0.03), 0.011, segments=8)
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
    ob.location = (x, s * beam_y, beam_z)
    ob.rotation_euler = (-s * math.radians(22), 0, 0)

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
