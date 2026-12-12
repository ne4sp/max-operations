from typing import Literal

from app.schemas.common import APIModel

PhotoRetentionDays = Literal[7, 30, 90, 365]


class PhotoRetentionSettings(APIModel):
    photo_retention_days: PhotoRetentionDays
