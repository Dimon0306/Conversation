from pydantic import BaseModel, EmailStr, field_validator
from typing import Optional, List
from datetime import datetime

class UserCreate(BaseModel):
    username: str
    email: str
    password: str
    
    @field_validator('password')
    def validate_password(cls, v):
        if len(v) < 6:
            raise ValueError('Пароль должен быть не короче 6 символов')
        if len(v.encode('utf-8')) > 72:
            raise ValueError('Пароль слишком длинный (максимум 72 символа)')
        return v

class UserResponse(BaseModel):
    id: int
    username: str
    email: str
    created_at: datetime
    
    class Config:
        from_attributes = True  # 👈 ВАЖНО: Разрешает чтение из SQLAlchemy объектов

class Token(BaseModel):
    access_token: str
    token_type: str

class RoomCreate(BaseModel):
    name: str
    description: Optional[str] = ""
    category: str = "general"

class RoomResponse(BaseModel):
    id: int
    name: str
    description: Optional[str]
    category: str
    owner_id: int
    owner_username: Optional[str] = None
    created_at: datetime
    
    class Config:
        from_attributes = True # 👈 ВАЖНО: Без этого список комнат не вернется!

class MessageCreate(BaseModel):
    text: Optional[str] = None
    file_url: Optional[str] = None