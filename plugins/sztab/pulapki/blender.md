# Blender (bpy scripting, headless)

## bl-1 — `BVHTree.overlap` finds real triangle intersections; face tags survive triangulate and join
Symptom: need a numeric clipping test between parts of one mesh; unclear whether `mathutils.bvhtree.BVHTree.overlap` only compares bounding boxes and whether per-face tags survive mesh processing.
Cause: `overlap` tests actual triangle-triangle intersection (boxes that overlap without crossing return `[]`). An INT face attribute survives `bmesh.ops.triangulate`; `bpy.ops.object.join` fills it with 0 on objects that lack it.
Fix: tag faces with an INT face attribute before joining, read deformed vertices from `obj.evaluated_get(depsgraph).to_mesh()` per frame, build one `BVHTree.FromPolygons` per tag and count `overlap` pairs for forbidden tag pairs.
Tags: blender, bpy, bvh, mesh, python · verified: 2026-12
