from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class CapsuleBase(BaseModel):
    title: str
    target_datetime: datetime
    text: str | None = None
    media_files: list[str] = Field(default_factory=list)
    notify_email: str


class CapsuleCreate(CapsuleBase):
    pass


class CapsuleUpdate(CapsuleBase):
    pass


class CapsuleInDb(CapsuleBase):
    id: str
    owner_id: str
    created_at: datetime
    is_opened: bool = False
    email_sent: bool = False


class CapsuleResponse(BaseModel):
    id: str
    title: str
    target_datetime: datetime
    notify_email: str
    status: str
    text: str | None = None
    media_files: list[str] = Field(default_factory=list)


PromptTone = Literal["reflective", "inspiring", "nostalgic"]


class GeneratePromptRequest(BaseModel):
    topic: str = Field(..., min_length=1, max_length=300)
    tags: list[str] = Field(default_factory=list)
    unlock_date: str | None = None
    tone: PromptTone = "reflective"


class GeneratePromptResponse(BaseModel):
    prompt_questions: list[str] = Field(..., min_length=3, max_length=3)
    draft_letter: str = Field(..., min_length=1)
