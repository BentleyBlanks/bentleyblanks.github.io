"""Measure the portrait studio's diffuse response on the fitted head in Blender."""
from pathlib import Path

import bpy
from mathutils import Vector


def Capture(workDir):
    scene = bpy.context.scene
    mesh = bpy.data.objects['Nier']
    camera = scene.camera
    material = bpy.data.materials.new('Nier portrait reflectance probe')
    material.use_nodes = True
    shader = next(node for node in material.node_tree.nodes if node.type == 'BSDF_PRINCIPLED')
    shader.inputs['Roughness'].default_value = .60
    shader.inputs['Specular IOR Level'].default_value = .25
    original = mesh.data.materials[0]
    previous = (camera.matrix_world.copy(), camera.data.ortho_scale, scene.render.filepath)
    output = Path(workDir) / 'PortraitResponse'
    output.mkdir(parents=True,exist_ok=True)
    try:
        mesh.data.materials[0] = material
        camera.data.type = 'ORTHO'
        camera.data.ortho_scale = .300
        target = Vector((0,-.05,1.171))
        camera.location = target+Vector((0,-4,0))
        camera.rotation_euler = (target-camera.location).to_track_quat('-Z','Y').to_euler()
        assert (scene.render.resolution_x,scene.render.resolution_y,scene.render.resolution_percentage) == (1280,720,100)
        for value in [0,32,64,96,128,160,192,224,255]:
            srgb = value/255
            linear = srgb/12.92 if srgb<=.04045 else ((srgb+.055)/1.055)**2.4
            shader.inputs['Base Color'].default_value = (linear,linear,linear,1)
            scene.render.filepath = str(output/f'Gray_{value:03d}.png')
            bpy.ops.render.render(write_still=True)
    finally:
        mesh.data.materials[0] = original
        camera.matrix_world,camera.data.ortho_scale,scene.render.filepath = previous
        bpy.data.materials.remove(material)
