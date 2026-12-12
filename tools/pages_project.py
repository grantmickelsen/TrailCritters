"""Check or create the project's static, direct-upload Pages configuration."""
import json
import os
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def request(path, payload=None):
    account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
    token = os.environ["CLOUDFLARE_API_TOKEN"]
    endpoint = f"https://api.cloudflare.com/client/v4/accounts/{account}/{path}"
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
    data = json.dumps(payload).encode() if payload is not None else None
    try:
        with urlopen(Request(endpoint, data=data, headers=headers), timeout=30) as response:
            result = json.load(response)
            return response.status, result.get("result")
    except HTTPError as error:
        # Report status only. Request URLs and account metadata stay private.
        return error.code, None


def main():
    name = os.environ["PROJECT"]
    path = "pages/projects"
    status, project = request(f"{path}/{name}")
    if status == 404:
        status, project = request(path, {"name": name, "production_branch": "main"})
    if not project or status not in (200, 201):
        raise SystemExit(f"Cloudflare Pages project request failed with HTTP {status}")
    if project["name"] != name or project["production_branch"] != "main" or project.get("source"):
        raise SystemExit("Expected the TrailCritters direct-upload Pages project on main")
    print("Cloudflare Pages project ready at https://" + project["subdomain"])
    status, subscriptions = request("subscriptions")
    if status == 200 and isinstance(subscriptions, list):
        active = [s for s in subscriptions if str(s.get("state", "")).lower() == "active"]
        paid = sum(isinstance(s.get("price"), (float, int)) and s["price"] > 0 for s in active)
        print(f"Cloudflare billing scope verified. Active subscriptions with a recurring charge: {paid}.")
    else:
        print(f"Cloudflare billing details require account access beyond the Pages token (HTTP {status}).")


if __name__ == "__main__":
    main()
