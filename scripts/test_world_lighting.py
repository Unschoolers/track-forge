"""Run with python -m unittest discover -s scripts -p test_world_lighting.py."""
import importlib.util
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np
from PIL import Image

SPEC = importlib.util.spec_from_file_location(
    "bake_world_lighting", Path(__file__).with_name("bake-world-lighting.py"))
assert SPEC and SPEC.loader
bake = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bake)

FLAT = (128, 128, 255)


class WorldLightingTests(unittest.TestCase):
    def test_flat_normals_produce_no_ambient_or_water_light(self):
        normals = np.zeros((7, 9, 3))
        normals[..., 2] = 1
        np.testing.assert_array_equal(bake.ambient_curvature(normals, np.ones((7, 9)), True), 0)
        np.testing.assert_array_equal(bake.water_light(normals), 0)

    def test_curvature_lifts_convex_relief_and_darkens_crevices(self):
        normals = np.zeros((5, 5, 3))
        normals[..., 0] = np.linspace(-.2, .2, 5)
        normals[..., 1] = np.linspace(.3, -.3, 5)[:, None]
        coverage = np.ones((5, 5))
        convex = bake.ambient_curvature(normals, coverage, False)
        concave = bake.ambient_curvature(-normals, coverage, False)
        self.assertEqual(convex[2, 2], bake.CURVATURE_LIMIT)
        self.assertEqual(concave[2, 2], -bake.CURVATURE_LIMIT)

    def test_curvature_follows_nonsymmetric_reflected_and_rotated_cells(self):
        y, x = np.mgrid[0:5, 0:7]
        normals = np.stack((x * y / 500, (2 * x + y * y) / 500, np.ones_like(x)), axis=2)
        coverage = np.ones((5, 7))
        coverage[1:3, 2:5] = .5
        expected = bake.ambient_curvature(normals, coverage, (True, False))
        mirrored = normals[:, ::-1].copy()
        mirrored[..., 0] *= -1
        reflected = bake.ambient_curvature(mirrored, coverage[:, ::-1], (True, False))
        np.testing.assert_allclose(reflected, expected[:, ::-1])
        rotated = np.rot90(normals).copy()
        rotated[..., 0], rotated[..., 1] = -rotated[..., 1].copy(), rotated[..., 0].copy()
        turned = bake.ambient_curvature(rotated, np.rot90(coverage), (False, True))
        np.testing.assert_allclose(turned, np.rot90(expected))

    def test_wrap_and_interpolation_use_opposite_edges_only_on_declared_axis(self):
        normals = np.zeros((4, 4, 3))
        normals[:, -1, 0] = .08
        coverage = np.ones((4, 4))
        wrapped = bake.ambient_curvature(normals, coverage, (True, False))
        clamped = bake.ambient_curvature(normals, coverage, (False, True))
        self.assertLess(wrapped[0, 0], 0)
        self.assertEqual(clamped[0, 0], 0)
        field = np.array([[0, 0, 0, 1]])
        self.assertGreater(bake.resample_axis(field, 8, 1, True)[0, 0], 0)
        self.assertEqual(bake.resample_axis(field, 8, 1, False)[0, 0], 0)

    def test_transparent_neighbors_cannot_create_curvature_cliffs(self):
        normals = np.zeros((5, 5, 3))
        normals[2, 3, 0] = .8
        coverage = np.ones((5, 5))
        coverage[2, 3] = 0
        self.assertEqual(bake.ambient_curvature(normals, coverage, False)[2, 2], 0)

    def test_water_only_direction_favors_northwest_normal(self):
        normals = np.array([[[-.07, .07, 1], [.07, -.07, 1]]])
        response = bake.water_light(normals)
        self.assertGreater(response[0, 0], 0)
        self.assertLess(response[0, 1], 0)
        self.assertLessEqual(np.max(np.abs(response)), bake.WATER_LIGHT_LIMIT)

    def test_scenery_retains_warm_upper_left_cool_lower_right_and_alpha(self):
        pixels = np.zeros((12, 12, 4), dtype=np.uint8)
        pixels[3:9, 3:9] = (100, 100, 100, 210)
        lit = bake.scenery_rim(pixels)
        self.assertEqual(tuple(lit[4, 4]), (111, 106, 102, 210))
        self.assertEqual(tuple(lit[7, 7]), (89, 94, 98, 210))
        np.testing.assert_array_equal(lit[..., 3], pixels[..., 3])
        np.testing.assert_array_equal(lit[pixels[..., 3] == 0], pixels[pixels[..., 3] == 0])

    def test_atlas_cells_bake_in_isolation_at_diffuse_resolution(self):
        source = Image.new("RGBA", (24, 12), (140, 90, 40, 210))
        source.paste((10, 240, 210, 100), (12, 0, 24, 12))
        normal = Image.new("RGB", (12, 6), FLAT)
        normal.paste((200, 100, 220), (6, 0, 8, 6))
        sheet = bake.maps.Sheet("environments/scenery/test.webp", 2, 1, 6, (.5, .5), (False, False))
        baked = bake.bake_sheet(source, normal, sheet)
        self.assertEqual(baked.size, source.size)
        self.assertEqual(baked.crop((0, 0, 12, 12)).tobytes(), source.crop((0, 0, 12, 12)).tobytes())
        self.assertNotEqual(baked.crop((12, 0, 24, 12)).tobytes(), source.crop((12, 0, 24, 12)).tobytes())
        self.assertEqual(baked.getchannel("A").tobytes(), source.getchannel("A").tobytes())

    def test_webp_encoding_preserves_all_alpha_levels(self):
        pixels = np.zeros((16, 16, 4), dtype=np.uint8)
        pixels[..., :3] = (150, 50, 200)
        pixels[..., 3] = np.arange(256, dtype=np.uint8).reshape(16, 16)
        with TemporaryDirectory() as temp:
            path = Path(temp) / "test.webp"
            bake.save_baked(Image.fromarray(pixels), path)
            with Image.open(path) as artifact:
                np.testing.assert_array_equal(np.asarray(artifact)[..., 3], pixels[..., 3])


if __name__ == "__main__":
    unittest.main()
