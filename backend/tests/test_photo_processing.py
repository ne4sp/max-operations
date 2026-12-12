from io import BytesIO

from PIL import Image

from app.api.v1.endpoints.requests import (
    MAX_STORED_IMAGE_BYTES,
    THUMBNAIL_MAX_DIMENSION,
    _process_image,
)


def test_large_photo_is_compressed_and_has_a_small_thumbnail() -> None:
    source = Image.effect_noise((3000, 2000), 100).convert("RGB")
    source_buffer = BytesIO()
    source.save(source_buffer, format="JPEG", quality=95)
    assert len(source_buffer.getvalue()) > 3 * 1024 * 1024

    full_image, thumbnail = _process_image(source_buffer.getvalue())

    assert len(full_image) <= MAX_STORED_IMAGE_BYTES
    with Image.open(BytesIO(full_image)) as decoded_full:
        assert decoded_full.format == "WEBP"
        assert max(decoded_full.size) <= 1920
    with Image.open(BytesIO(thumbnail)) as decoded_thumbnail:
        assert decoded_thumbnail.format == "WEBP"
        assert max(decoded_thumbnail.size) <= THUMBNAIL_MAX_DIMENSION
