"""Read-only Google prerequisite checks using ADC; never enables APIs or billing."""

import argparse
import json
import logging

import google.auth
from dotenv import load_dotenv
from google.auth.transport.requests import AuthorizedSession

from config import ConfigurationError, required


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--env-file", default=".env")
    args = parser.parse_args()
    load_dotenv(args.env_file, override=False)
    logging.disable(logging.CRITICAL)
    permissions = [
        "aiplatform.endpoints.predict",
        "run.services.create",
        "run.services.get",
        "run.services.update",
        "serviceusage.services.use",
    ]
    try:
        project = required("GOOGLE_CLOUD_PROJECT")
        credentials, _ = google.auth.default(
            scopes=["https://www.googleapis.com/auth/cloud-platform"]
        )
        with AuthorizedSession(credentials) as session:
            billing = session.get(
                f"https://cloudbilling.googleapis.com/v1/projects/{project}/billingInfo",
                timeout=15,
            )
            iam = session.post(
                f"https://cloudresourcemanager.googleapis.com/v1/projects/{project}:testIamPermissions",
                json={"permissions": permissions},
                timeout=15,
            )
            enabled = {}
            for service in ["aiplatform.googleapis.com", "run.googleapis.com"]:
                response = session.get(
                    f"https://serviceusage.googleapis.com/v1/projects/{project}/services/{service}",
                    timeout=15,
                )
                enabled[service] = (
                    response.json().get("state")
                    if response.ok
                    else f"HTTP {response.status_code}"
                )
            granted = iam.json().get("permissions", []) if iam.ok else []
            result = {
                "billing_http": billing.status_code,
                "billing_enabled": billing.json().get("billingEnabled")
                if billing.ok
                else None,
                "iam_http": iam.status_code,
                "granted_permissions": granted,
                "missing_or_unverified_permissions": sorted(
                    set(permissions) - set(granted)
                ),
                "services": enabled,
                "cloud_run_region": required("CLOUD_RUN_REGION"),
                "deployment_verified": False,
            }
    except ConfigurationError as exc:
        print(json.dumps({"status": "blocked", "error": str(exc)}))
        return 2
    except Exception as exc:  # noqa: BLE001 - CLI boundary must redact provider exceptions
        print(json.dumps({"status": "blocked", "error_type": type(exc).__name__}))
        return 1
    print(json.dumps(result))
    return (
        0
        if result["billing_enabled"]
        and not result["missing_or_unverified_permissions"]
        and all(state == "ENABLED" for state in enabled.values())
        else 1
    )


if __name__ == "__main__":
    raise SystemExit(main())
