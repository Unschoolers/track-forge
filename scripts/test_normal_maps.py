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
    def test_city_bake_matches_world_pavement_and_brush_settings(self):
        city = maps.city_paint_sheets()
        expected = {"ground", "concrete", "brick-paving", "service-asphalt"}
        self.assertCountEqual([sheet.source for sheet in city],
                              [f"environments/cityscape/{name}.webp" for name in expected])
        world = maps.world_sheets()
        for sheet in city:
            self.assertEqual(world.count(sheet), 1)
            self.assertEqual(sheet.max_cell, 512)
            self.assertEqual(sheet.wrap, (True,))
        ground = next(sheet for sheet in city if Path(sheet.source).stem == "ground")
        self.assertEqual(ground.strengths, (.8,))

    def test_flat_color_and_transparent_gutters_are_neutral(self):
        flat = Image.new("RGBA", (8, 8), (90, 70, 50, 255))
        self.assertEqual(maps.normal_cell(flat, 2, True).getcolors(), [(64, FLAT)])
        flat.putpixel((4, 4), (255, 255, 255, 0))
        self.assertEqual(maps.normal_cell(flat, 2, False).getcolors(), [(64, FLAT)])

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

    def test_shoulder_sampling_wraps_only_along_the_road(self):
        source = Image.new("RGBA", (8, 8), (0, 0, 0, 255))
        source.paste((255, 255, 255, 255), (0, 7, 8, 8))
        source.paste((255, 255, 255, 255), (7, 0, 8, 8))
        edge = maps.normal_cell(source, 1, (False, True)).getpixel((0, 0))
        self.assertEqual(edge[0], FLAT[0])
        self.assertLess(edge[1], FLAT[1])

    def test_fine_relief_removes_broad_lighting_without_losing_surface_detail(self):
        source = Image.new("L", (16, 16))
        source.putdata([x * 12 for _ in range(16) for x in range(16)])
        self.assertNotEqual(maps.normal_cell(source, 1, False).getpixel((8, 8)), FLAT)
        self.assertEqual(maps.normal_cell(source, 1, False, fine_detail=True).getpixel((8, 8)), FLAT)
        source.putpixel((9, 8), 200)
        self.assertLess(maps.normal_cell(source, 1, False, fine_detail=True).getpixel((8, 8))[0], FLAT[0])

    def test_atlas_cells_do_not_bleed_and_are_bounded(self):
        source = Image.new("RGBA", (32, 16), (10, 10, 10, 255))
        source.paste((240, 240, 240, 255), (16, 0, 32, 16))
        sheet = maps.Sheet("atlas.webp", 2, 1, 8, (2, 2), (True, True))
        result = maps.build_sheet(source, sheet)
        self.assertEqual(result.size, (16, 8))
        self.assertEqual(result.getcolors(), [(128, FLAT)])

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
        self.assertGreater(len(first.getcolors(maxcolors=first.width * first.height)), 1)
        self.assertEqual(first.getpixel((0, 0)), FLAT)
        self.assertLess(first.getpixel((0, 8))[0], 128)
        self.assertGreater(first.getpixel((31, 8))[0], 128)

    def test_wave_normals_ignore_caustics_and_are_not_flat(self):
        plain = Image.new("RGBA", (64, 64), (0, 80, 180, 255))
        caustics = plain.copy()
        caustics.paste((255, 255, 255, 255), (8, 12, 40, 30))
        first = maps.wave_normal_cell(plain, .3)
        self.assertEqual(first.tobytes(), maps.wave_normal_cell(caustics, .3).tobytes())
        self.assertGreater(len(first.getcolors(maxcolors=first.width * first.height)), 10)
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
        self.assertEqual(len(sheets), 63)
        self.assertEqual(len({sheet.source for sheet in sheets}), len(sheets))
        for environment in maps.ENVIRONMENTS:
            for material in ("ground", "roads", "polish"):
                self.assertIn(f"environments/{environment}/{material}.webp",
                              {sheet.source for sheet in sheets})
        for sheet in sheets:
            self.assertEqual(len(sheet.strengths), sheet.columns * sheet.rows)
            self.assertEqual(len(sheet.wrap), sheet.columns * sheet.rows)
            self.assertLessEqual(sheet.max_cell, 512)

    def test_world_scope_contains_only_environment_and_weather_maps(self):
        sheets = maps.world_sheets()
        self.assertEqual(len(sheets), 58)
        self.assertEqual({sheet.source.split("/")[0] for sheet in sheets}, {"environments", "weather"})
        self.assertEqual({sheet.source for sheet in maps.terrain_sheets()}, {
            "environments/cityscape/setts.webp", "environments/terrain/water.webp", "environments/terrain/slopes.webp",
            "environments/terrain/summits.webp", "environments/terrain/bridges.webp",
            "environments/terrain/patches.webp", "environments/meadow/water.webp",
            "environments/meadow/materials.webp", "environments/meadow/patches.webp",
            "environments/shoulders.webp", "weather/snow-ground.webp", "weather/snow-piles.webp",
        })

    def test_grass_paint_sheets_are_wrapped_and_bounded(self):
        sheets = maps.grass_paint_sheets()
        self.assertEqual({sheet.source for sheet in sheets}, {
            f"environments/meadow/{name}.webp" for name in ("dry-grass", "soil", "gravel")
        })
        for sheet in sheets:
            self.assertIn(sheet, maps.source_sheets())
            self.assertEqual((sheet.columns, sheet.rows, sheet.max_cell), (1, 1, 512))
            self.assertEqual(sheet.wrap, (True,))

    def test_kids_room_paint_has_wrapped_relief_at_world_scale(self):
        sheets = maps.kids_room_paint_sheets()
        self.assertEqual({sheet.source for sheet in sheets}, {
            f"environments/kids-room/{name}.webp" for name in ("hardwood", "knitted-wool", "quilt")
        })
        for sheet in sheets:
            self.assertIn(sheet, maps.world_sheets())
            self.assertEqual((sheet.columns, sheet.rows), (1, 1))
            self.assertEqual(sheet.source_cell, (512, 512))
            self.assertEqual(sheet.max_cell, 256)
            self.assertEqual(sheet.wrap, (True,))
            self.assertEqual(sheet.relief, "luminance")

    def test_scenery_atlases_cover_all_cells_at_half_resolution(self):
        expected_layouts = {
            "grass": (8, 2), "desert": (8, 2), "cityscape": (8, 2),
            "old-town": (4, 3), "downtown": (4, 2), "docks": (4, 3),
            "park": (4, 1), "festival": (4, 1),
            "desert-walls": (1, 1),
            "woodland": (4, 4), "broadleaf": (4, 1), "desert-habitat": (4, 4), "desert-strip": (4, 2), "desert-outposts": (4, 6),
            "kids-room": (8, 3), "bedroom": (4, 4), "plush": (4, 1), "shared": (8, 2),
            "house-views": (4, 3), "shelter-views": (4, 3), "tower-views": (4, 3),
            "bin-views": (4, 2),
        }
        sheets = maps.scenery_sheets()
        self.assertEqual({Path(s.source).stem: (s.columns, s.rows) for s in sheets}, expected_layouts)
        self.assertEqual(sum(s.columns * s.rows for s in sheets), 261)
        for sheet in sheets:
            if Path(sheet.source).stem in {"old-town", "downtown", "docks"}:
                self.assertEqual(sheet.source_cell, (192, 192))
                self.assertEqual(sheet.max_cell, 96)
            elif Path(sheet.source).stem in {"park", "festival"}:
                self.assertEqual(sheet.source_cell, (128, 128))
                self.assertEqual(sheet.max_cell, 64)
            else:
                self.assertEqual(sheet.source_cell, (256, 256))
                self.assertEqual(sheet.max_cell, 128)
            self.assertFalse(any(sheet.wrap))

    def test_district_sheets_use_city_strength_and_static_detail_relief(self):
        names = {"old-town", "downtown", "docks", "park", "festival"}
        sheets = [s for s in maps.scenery_sheets() if Path(s.source).stem in names]
        self.assertEqual({Path(s.source).stem for s in sheets}, names)
        for sheet in sheets:
            self.assertEqual(sheet.strengths, (.34,) * sheet.columns * sheet.rows)
            self.assertEqual(sheet.relief, "detail")
            self.assertFalse(any(sheet.wrap))
            cell_size = 128 if Path(sheet.source).stem in {"park", "festival"} else 192
            self.assertEqual(sheet.source_cell, (cell_size, cell_size))
            self.assertEqual(sheet.max_cell, cell_size // 2)

    def test_city_cutouts_preserve_transparent_gutters_and_paint_after_baking(self):
        root = Path(__file__).resolve().parents[1] / "src" / "assets"
        for sheet in maps.scenery_sheets():
            if Path(sheet.source).stem not in {"old-town", "downtown", "docks", "park", "festival"}:
                continue
            size, _ = sheet.source_cell
            for folder in (root, root / "baked"):
                with Image.open(folder / sheet.source) as image:
                    self.assertEqual(image.mode, "RGBA")
                    for index in range(sheet.rows * sheet.columns):
                        with self.subTest(path=folder / sheet.source, cell=index):
                            x = (index % sheet.columns) * size
                            y = (index // sheet.columns) * size
                            cell = image.crop((x, y, x + size, y + size))
                            left, top, right, bottom = cell.getchannel("A").getbbox()
                            self.assertGreaterEqual(min(left, top, size - right, size - bottom), 4)
                            # Check for a usable patch even after lossy texture compression.
                            keyed = sum(n for n, (r, g, b, a) in cell.getcolors(size * size)
                                        if a > 120 and min(r, b) - g > max(7, abs(r - b)))
                            self.assertGreaterEqual(keyed, 64)

    def test_woodland_uses_grass_strength_and_static_detail_relief(self):
        sheet = next(s for s in maps.scenery_sheets() if s.source.endswith("/woodland.webp"))
        self.assertEqual(sheet.source, "environments/scenery/woodland.webp")
        self.assertEqual(sheet.strengths, (.58,) * 16)
        self.assertEqual(sheet.relief, "detail")

    def test_stale_atlas_with_divisible_dimensions_is_rejected(self):
        sheet = next(s for s in maps.scenery_sheets() if s.source.endswith("/shared.webp"))
        with self.assertRaisesRegex(ValueError, "Unexpected source cell dimensions"):
            maps.build_sheet(Image.new("RGBA", (1024, 512)), sheet)


if __name__ == "__main__":
    unittest.main()
