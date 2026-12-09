"""Benchmark endpoints, one module each. Every users-* service implements
them with the same behavior and output."""

from fastapi import APIRouter

from . import cpu, image, json, ping, search, sort

router = APIRouter(prefix="/users-python")
router.add_api_route("/ping", ping.ping, methods=["GET"])
router.add_api_route("/json", json.json_items, methods=["GET"])
router.add_api_route("/cpu", cpu.cpu, methods=["GET"])
router.add_api_route("/sort", sort.sort, methods=["GET"])
router.add_api_route("/search", search.search, methods=["GET"])
router.add_api_route("/image", image.image, methods=["GET"])
