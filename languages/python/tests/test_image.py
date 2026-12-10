"""The numpy image code must produce the same bytes as the pixel loops the
other services run."""

from bench import image


def test_source_array_matches_loop() -> None:
    assert image.source_array().tobytes() == bytes(image.source_image())


def test_blur_native_matches_loop() -> None:
    assert image.box_blur_native(image.source_array()) == bytes(image.box_blur(image.source_image()))
