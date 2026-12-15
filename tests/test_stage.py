import unittest

from tools.stage import search_bucket


class SearchBucketTest(unittest.TestCase):
    def test_matches_the_browser_bucket_hash(self):
        # Values from src/search-bucket.ts, which places the trail fragment buckets.
        self.assertEqual(search_bucket("usgs-{2663D205-59D8-43F6-B695-0DEF56C48417}"), 1)
        self.assertEqual(search_bucket("usgs-{371B1F86-C5FD-4CFA-AFBA-407DE38937BC}"), 42)
        self.assertEqual(search_bucket("osm-r-6451906"), 6)
        self.assertEqual(search_bucket("Año"), 31)


if __name__ == "__main__":
    unittest.main()
