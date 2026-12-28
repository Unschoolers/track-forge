"""Run from the repository root: python -m unittest discover -s scripts -p 'test_normal_maps.py'."""
import importlib.util
from pathlib import Path
import sys
import unittest

from PIL import Image

SPEC = importlib.util.spec_from_file_location(
    "generate_normal_maps", Path(__file__).with_name("generate-normal-maps.py"))
assert SPEC and SPEC.loader
maps = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = maps
SPEC.loader.exec_module(maps)

FLAT = (128, 128, 255)


class NormalMapTests(unittest.TestCase):
    def test_flat_color_and_transparent_gutters_are_neutral(self):
        flat = Image.new("RGBA", (8, 8), (90, 70, 50, 255))
        self.assertEqual(set(maps.normal_cell(flat, 2, True).getdata()), {FLAT})
        flat.putpixel((4, 4), (255, 255, 255, 0))
        self.assertEqual(set(maps.normal_cell(flat, 2, False).getdata()), {FLAT})

    def test_height_gradients_point_in_expected_directions(self):
        source = Image.new("RGBA", (8, 8))
        for y in range(8):
            for x in range(8):
                value = 20 * (x + y)
                value = min(value, 255)
                source.putpixel((x, y), (value, value, value, 255))
        normal = maps.normal_cell(source, 2, False).getpixel((3, 3))
        self.assertLess(normal[0], 128)
        self.assertGreater(normal[1], 128)
        self.assertGreater(normal[2], 128)
        decoded = [channel / 127.5 - 1 for channel in normal]
        self.assertAlmostEqual(sum(v * v for v in decoded), 1, delta=.02)

    def test_wrapping_samples_opposite_edge(self):
        source = Image.new("RGBA", (4, 4), (0, 0, 0, 255))
        for y in range(4):
            source.putpixel((3, y), (255, 255, 255, 255))
        self.assertGreater(maps.normal_cell(source, 1, True).getpixel((0, 1))[0], 128)
        self.assertEqual(maps.normal_cell(source, 1, False).getpixel((0, 1)), FLAT)

    def test_atlas_cells_do_not_bleed_and_are_bounded(self):
        source = Image.new("RGBA", (32, 16), (10, 10, 10, 255))
        source.paste((240, 240, 240, 255), (16, 0, 32, 16))
        sheet = maps.Sheet("atlas.webp", 2, 1, 8, (2, 2), (True, True))
        result = maps.build_sheet(source, sheet)
        self.assertEqual(result.size, (16, 8))
        self.assertEqual(set(result.getdata()), {FLAT})

    def test_vehicle_normals_ignore_paint_and_have_curvature(self):
        plain = Image.new("RGBA", (32, 16), (180, 0, 0, 255))
        stripes = plain.copy()
        stripes.paste((255, 255, 255, 255), (4, 5, 28, 8))
        first = maps.vehicle_normal_cell(plain, "red", .65)
        second = maps.vehicle_normal_cell(stripes, "red", .65)
        self.assertEqual(first.tobytes(), second.tobytes())
        self.assertLess(first.getpixel((0, 8))[0], 128)
        self.assertGreater(first.getpixel((31, 8))[0], 128)
        self.assertLess(first.getpixel((16, 15))[1], 128)
        stripes.putpixel((0, 0), (255, 255, 255, 0))
        self.assertEqual(maps.vehicle_normal_cell(stripes, "red", .65).getpixel((0, 0)), FLAT)

    def test_sleigh_normal_uses_geometry_not_gold_trim_or_red_livery(self):
        sheet = next(s for s in maps.source_sheets() if s.source == maps.SLEIGH_SOURCE)
        source = Image.new("RGBA", (32, 16), (180, 0, 0, 255))
        source.putpixel((0, 0), (0, 0, 0, 0))
        alternate = source.copy()
        alternate.paste((255, 200, 0, 255), (5, 3, 27, 5))
        first = maps.build_sheet(source, sheet)
        self.assertEqual(first.tobytes(), maps.build_sheet(alternate, sheet).tobytes())
        self.assertGreater(len(set(first.getdata())), 1)
        self.assertEqual(first.getpixel((0, 0)), FLAT)
        self.assertLess(first.getpixel((0, 8))[0], 128)
        self.assertGreater(first.getpixel((31, 8))[0], 128)

    def test_wave_normals_ignore_caustics_and_are_not_flat(self):
        plain = Image.new("RGBA", (64, 64), (0, 80, 180, 255))
        caustics = plain.copy()
        caustics.paste((255, 255, 255, 255), (8, 12, 40, 30))
        first = maps.wave_normal_cell(plain, .3)
        self.assertEqual(first.tobytes(), maps.wave_normal_cell(caustics, .3).tobytes())
        self.assertGreater(len(set(first.getdata())), 10)
        for i in range(64):
            self.assertLessEqual(max(abs(a-b) for a,b in zip(first.getpixel((0,i)), first.getpixel((63,i)))), 5)
            self.assertLessEqual(max(abs(a-b) for a,b in zip(first.getpixel((i,0)), first.getpixel((i,63)))), 5)

    def test_carpet_relief_is_reduced(self):
        sheet = next(s for s in maps.source_sheets() if s.source == "environments/kids-room/ground.webp")
        self.assertEqual(sheet.strengths, (.45,))
        source = Image.new("RGBA", (8, 8), (20, 20, 20, 255))
        source.paste((200, 200, 200, 255), (4, 0, 8, 8))
        soft = maps.normal_cell(source, sheet.strengths[0], True).getpixel((3, 4))
        strong = maps.normal_cell(source, 1.0, True).getpixel((3, 4))
        self.assertGreater(soft[0], strong[0])
        self.assertGreater(soft[2], strong[2])

    def test_all_environments_and_shared_artwork_are_covered(self):
        sheets = maps.source_sheets()
        self.assertEqual(len(sheets), 26)
        self.assertEqual(len({sheet.source for sheet in sheets}), len(sheets))
        for environment in maps.ENVIRONMENTS:
            for material in ("ground", "roads", "polish"):
                self.assertIn(f"environments/{environment}/{material}.webp",
                              {sheet.source for sheet in sheets})
        for sheet in sheets:
            self.assertEqual(len(sheet.strengths), sheet.columns * sheet.rows)
            self.assertEqual(len(sheet.wrap), sheet.columns * sheet.rows)
            self.assertLessEqual(sheet.max_cell, 512)

    def test_grass_paint_sheets_are_wrapped_and_bounded(self):
        sheets = maps.grass_paint_sheets()
        self.assertEqual({sheet.source for sheet in sheets}, {
            f"environments/meadow/{name}.webp" for name in ("dry-grass", "soil", "gravel")
        })
        for sheet in sheets:
            self.assertIn(sheet, maps.source_sheets())
            self.assertEqual((sheet.columns, sheet.rows, sheet.max_cell), (1, 1, 512))
            self.assertEqual(sheet.wrap, (True,))

    def test_shared_tree_atlas_has_three_complete_rows(self):
        sheet = next(s for s in maps.source_sheets() if s.source == "environments/scenery/shared.webp")
        self.assertEqual((sheet.columns, sheet.rows), (2, 3))
        self.assertEqual(len(sheet.strengths), 6)
        self.assertEqual(len(sheet.wrap), 6)


if __name__ == "__main__":
    unittest.main()
