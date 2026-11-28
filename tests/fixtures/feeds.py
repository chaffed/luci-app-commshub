#!/usr/bin/env python3
"""A stand-in for the information page's sources, for tests/info.test.sh:
the National Weather Service API (alerts and a forecast) and four ArcGIS
feature services shaped like the public feeds behind Oregon OEM's Public
RAPTOR map. The answers carry markup, "|", line breaks and an Extreme
alert, so the page's escaping is tested. Every request (path, query and
User-Agent) is appended to LOG, so the test can check what was asked for.
GET /_down makes every source answer 503 until GET /_up.

    feeds.py PORT LOG
"""
import json
import sys
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT, LOG = int(sys.argv[1]), sys.argv[2]
DOWN = [False]

ALERTS = {"type": "FeatureCollection", "features": [
    {"properties": {"id": "a1", "event": "Flood Warning", "severity": "Severe",
                    "headline": "Flood Warning for the McKenzie River <script>alert(1)</script>",
                    "expires": "2026-11-29T18:00:00-08:00",
                    "instruction": "Move to higher ground.\nDo not drive through water | turn around."}},
    {"properties": {"id": "a2", "event": "Extreme Wind Warning", "severity": "Extreme",
                    "headline": "Winds to 90 mph", "expires": "2026-11-29T06:00:00-08:00", "instruction": None}},
]}
FORECAST = {"properties": {"periods": [
    {"name": "Tonight", "temperature": 41, "temperatureUnit": "F", "shortForecast": "Rain <b>likely</b>",
     "detailedForecast": "Rain. Low around 41."},
    {"name": "Saturday", "temperature": 49, "temperatureUnit": "F", "shortForecast": "Showers",
     "detailedForecast": "Showers. High near 49."},
]}}
LAYERS = {
    "evacuation": [{"OBJECTID": 1, "Fire_Name": "Cedar Creek", "Fire_Evacuation_Level": "3 - GO NOW", "Evac_Area_Name": "Oakridge",
              "County": "Lane", "last_edited_date": 1795800000000,
              "Editor_Email": "editor@example.org", "Editor_Phone": "555-0100"}],
    "shelter": [{"ObjectID": 7, "active_site_name": "Lane Events Center", "active_site_address": "796 W 13th Ave",
                 "active_city": "Eugene", "active_site_status": "Open", "active_site_pet_shelter_type": "Co-located"}],
    "fire": [{"OBJECTID": 3, "IncidentName": "RX Ursa - CGRD", "IncidentSize": 44, "PercentContained": None,
              "IncidentTypeCategory": "RX", "ModifiedOnDateTime_dt": 1795545055290}],
    "road": [{"ObjectId": 5, "attributes_route": "OR-569", "attributes_locationName": "BELTLINE",
              "attributes_eventSubTypeName": "High-water", "attributes_comments": "High water. Prepare to slow.",
              "attributes_odotSeverityDescript": "Estimated delay under 20 minutes", "attributes_lastUpdated": 1795878350203},
             # ODOT lists some incidents twice, with different update times.
             {"ObjectId": 6, "attributes_route": "OR-569", "attributes_locationName": "BELTLINE",
              "attributes_eventSubTypeName": "High-water", "attributes_comments": "High water. Prepare to slow.",
              "attributes_odotSeverityDescript": "Estimated delay under 20 minutes", "attributes_lastUpdated": 1795878950000}],
}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        with open(LOG, "a") as f:
            f.write("%s?%s UA=%s\n" % (u.path, urllib.parse.unquote(u.query), self.headers.get("User-Agent")))
        if u.path == "/_down":
            DOWN[0] = True
            return self.send(200, {})
        if u.path == "/_up":
            DOWN[0] = False
            return self.send(200, {})
        if DOWN[0]:
            return self.send(503, {"error": "down"})
        if u.path == "/alerts/active":
            return self.send(200, ALERTS)
        if u.path == "/gridpoints/PQR/85,39/forecast":
            return self.send(200, FORECAST)
        name = u.path.strip("/").split("/")[0]
        if name in LAYERS:
            fields = urllib.parse.parse_qs(u.query).get("outFields", ["*"])[0].split(",")
            rows = [{"attributes": {k: v for k, v in r.items() if k in fields}} for r in LAYERS[name]]
            return self.send(200, {"features": rows})
        self.send(404, {"error": "not found"})


ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
