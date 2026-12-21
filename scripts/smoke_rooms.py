"""Opt-in real Firebase/Firestore access and persistence check; synthetic identities."""

import json
import os
from concurrent.futures import ThreadPoolExecutor

import httpx
from dotenv import dotenv_values, load_dotenv
from firebase_admin import auth

from room_api import FIRESTORE_DATABASE, database, firebase_app


def main():
    load_dotenv(".env")
    config = json.loads(dotenv_values("frontend/.env.local")["VITE_FIREBASE_CONFIG"])
    base = os.getenv("SAMEPAGE_URL", "http://127.0.0.1:8770")
    users = []
    room_id = None
    with httpx.Client(timeout=20) as client:
        try:
            for _ in range(3):
                r = client.post(
                    "https://identitytoolkit.googleapis.com/v1/accounts:signUp",
                    params={"key": config["apiKey"]},
                    json={"returnSecureToken": True},
                )
                r.raise_for_status()
                users.append(r.json())
            headers = [{"Authorization": "Bearer " + u["idToken"]} for u in users]
            r = client.post(
                base + "/api/v1/rooms", headers=headers[0], json={"name": "Smoke Alice"}
            )
            assert r.status_code == 201
            created = r.json()
            room_id = created["room"]["id"]
            url = base + "/api/v1/rooms/" + room_id
            assert client.get(url, headers=headers[1]).status_code == 403
            assert (
                client.post(
                    url + "/join",
                    headers=headers[1],
                    json={"name": "Bob", "invite": "incorrect"},
                ).status_code
                == 403
            )
            assert (
                client.post(
                    url + "/join",
                    headers=headers[1],
                    json={
                        "name": "Bob",
                        "invite": created["invite"],
                        "uid": users[0]["localId"],
                    },
                ).status_code
                == 422
            )

            def join(_):
                return client.post(
                    url + "/join",
                    headers=headers[1],
                    json={"name": "Smoke Bob", "invite": created["invite"]},
                ).status_code

            with ThreadPoolExecutor(max_workers=3) as pool:
                assert list(pool.map(join, range(3))) == [200] * 3
            if os.getenv("VOICE_SMOKE"):
                assert (
                    client.post(url + "/voice", headers=headers[2], json={}).status_code
                    == 403
                )
                assert (
                    client.post(url + "/voice", headers=headers[0], json={}).status_code
                    == 200
                )
                assert (
                    client.post(
                        url + "/voice", headers=headers[0], json={"uid": "forged"}
                    ).status_code
                    == 422
                )
            state = client.get(url, headers=headers[0]).json()
            assert len(state["members"]) == 2
            assert (
                client.get(url, headers={"Authorization": "Bearer forged"}).status_code
                == 401
            )
            assert (
                client.post(
                    url + "/consent", headers=headers[2], json={"consent": True}
                ).status_code
                == 403
            )
            assert client.get(url + "/events", headers=headers[2]).status_code == 403
            assert (
                client.post(
                    url + "/consent", headers=headers[1], json={"consent": True}
                ).status_code
                == 200
            )
            # A separate process/client reads authoritative persistence directly.
            stored = database().collection("rooms").document(room_id).get().to_dict()
            assert stored["members"][users[1]["localId"]]["consent"] is True
            assert len(stored["members"]) == 2 and "invite" not in stored
            direct = client.get(
                "https://firestore.googleapis.com/v1/projects/"
                + config["projectId"]
                + f"/databases/{FIRESTORE_DATABASE}/documents/rooms/"
                + room_id,
                headers=headers[0],
            )
            assert direct.status_code == 403
            assert client.post(url + "/leave", headers=headers[1]).status_code == 200
            assert client.get(url, headers=headers[1]).status_code == 403
            assert (
                client.post(
                    url + "/join", headers=headers[1], json={"name": "Smoke Bob"}
                ).status_code
                == 200
            )
            final = client.get(url, headers=headers[1]).json()
            assert len(final["members"]) == 2
            assert not next(
                m for m in final["members"] if m["id"] == users[1]["localId"]
            )["consent"]
            print(
                "PASS: real Firebase tokens, invitation/identity isolation, concurrent idempotent join, durable Firestore state, direct-client denial, leave/rejoin."
            )
        finally:
            if room_id:
                database().collection("rooms").document(room_id).delete()
            for u in users:
                auth.delete_user(u["localId"], app=firebase_app())


if __name__ == "__main__":
    main()
