"""Puts the two add-ons where Anki looks for them, then starts Anki without the question it has for new people."""

import json
import shutil
import sys

import aqt
from aqt.profiles import ProfileManager

ADDONS = "/data/addons21"
shutil.copytree("/opt/addons", ADDONS, dirs_exist_ok=True)
with open(f"{ADDONS}/2055492159/meta.json", "w") as file:
    # Every address, because Zuke is in another container. No website may ask, not even one on this machine.
    config = {"webBindAddress": "0.0.0.0", "webCorsOriginList": []}
    json.dump({"name": "AnkiConnect", "update_enabled": False, "config": config}, file)

# The very first start waits for a language to be chosen, before any add-on could answer.
ProfileManager.setDefaultLang = lambda self, _: self.setLang("en_US")

sys.argv = ["anki", "-b", "/data", "-l", "en"]
aqt.run()
