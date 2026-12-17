"""Supabase Storage for original documents. Files are private; the app serves them through signed URLs."""

from __future__ import annotations

import os

import httpx


class Storage:
    def __init__(self, bucket: str) -> None:
        url = os.environ.get("SUPABASE_URL") or os.environ.get("NEXT_PUBLIC_SUPABASE_URL")
        key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("SUPABASE_SECRET_KEY")
        if not url or not key:
            raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed to store documents.")
        self.base = url.strip().strip('"').rstrip("/") + "/storage/v1"
        self.bucket = bucket
        self.client = httpx.Client(headers={"Authorization": f"Bearer {key.strip()}", "apikey": key.strip()}, timeout=120)

    def ensure_bucket(self) -> None:
        response = self.client.post(f"{self.base}/bucket", json={"id": self.bucket, "name": self.bucket, "public": False})
        if response.status_code not in (200, 201) and "already exists" not in response.text.lower() and response.status_code != 409:
            response.raise_for_status()

    def put(self, path: str, data: bytes, content_type: str) -> str:
        response = self.client.post(f"{self.base}/object/{self.bucket}/{path}", content=data,
                                    headers={"Content-Type": content_type, "x-upsert": "true"})
        response.raise_for_status()
        return path

    def get(self, path: str) -> bytes:
        response = self.client.get(f"{self.base}/object/{self.bucket}/{path}")
        response.raise_for_status()
        return response.content
