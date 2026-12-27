from fastapi import FastAPI, Depends, HTTPException, WebSocket, WebSocketDisconnect, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session
from typing import List, Optional
from fastapi.security import OAuth2PasswordRequestForm
from database import engine, get_db, Base, SessionLocal
import os
import uuid
from datetime import datetime

from models import User, Room, RoomMember, Message
from schemas import UserCreate, UserResponse, RoomCreate, RoomResponse, Token
from auth import get_password_hash, verify_password, create_access_token, get_current_user

Base.metadata.create_all(bind=engine)

app = FastAPI(title="WorldChat API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

UPLOAD_DIR = "uploads"
os.makedirs(UPLOAD_DIR, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=UPLOAD_DIR), name="uploads")
app.mount("/static", StaticFiles(directory="frontend"), name="static")

from fastapi.responses import FileResponse

@app.get("/", include_in_schema=False)
async def serve_index():
    return FileResponse("frontend/index.html")

@app.get("/login", include_in_schema=False)
async def serve_login():
    return FileResponse("frontend/login.html")

@app.get("/app.html", include_in_schema=False)
async def serve_app():
    return FileResponse("frontend/app.html")

rooms_connections = {}

@app.post("/register", response_model=UserResponse)
def register(user: UserCreate, db: Session = Depends(get_db)):
    if len(user.password.encode('utf-8')) > 72:
        raise HTTPException(status_code=400, detail="Пароль слишком длинный")
    if db.query(User).filter(User.username == user.username).first():
        raise HTTPException(status_code=400, detail="Имя занято")
    if db.query(User).filter(User.email == user.email).first():
        raise HTTPException(status_code=400, detail="Email уже зарегистрирован")
    
    db_user = User(
        username=user.username,
        email=user.email,
        hashed_password=get_password_hash(user.password)
    )
    db.add(db_user)
    db.commit()
    db.refresh(db_user)
    return db_user

@app.post("/token", response_model=Token)
def login(form_data: OAuth2PasswordRequestForm = Depends(), db: Session = Depends(get_db)):
    user = db.query(User).filter(User.username == form_data.username).first()
    if not user or not verify_password(form_data.password, user.hashed_password):
        raise HTTPException(status_code=401, detail="Неверный логин или пароль")
    return {"access_token": create_access_token(data={"sub": user.username}), "token_type": "bearer"}

@app.post("/rooms", response_model=RoomResponse)
def create_room(room: RoomCreate, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db_room = Room(name=room.name, description=room.description, category=room.category, owner_id=current_user.id)
    db.add(db_room)
    db.commit()
    db.refresh(db_room)
    db.add(RoomMember(user_id=current_user.id, room_id=db_room.id, is_admin=True))
    db.commit()
    return db_room

@app.get("/rooms", response_model=List[RoomResponse])
def list_rooms(category: Optional[str] = None, search: Optional[str] = None, db: Session = Depends(get_db)):
    query = db.query(Room).filter(Room.is_private == False)
    if category and category != "all":
        query = query.filter(Room.category == category)
    if search:
        query = query.filter((Room.name.ilike(f"%{search}%")) | (Room.description.ilike(f"%{search}%")))
    
    rooms = query.order_by(Room.created_at.desc()).all()
    result = []
    for room in rooms:
        owner = db.query(User).filter(User.id == room.owner_id).first()
        result.append({
            "id": room.id, "name": room.name, "description": room.description,
            "category": room.category, "owner_id": room.owner_id,
            "owner_username": owner.username if owner else "Неизвестно",
            "created_at": room.created_at
        })
    return result

@app.delete("/rooms/{room_id}")
def delete_room(room_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    room = db.query(Room).filter(Room.id == room_id).first()
    if not room:
        raise HTTPException(status_code=404, detail="Комната не найдена")
    if room.owner_id != current_user.id:
        raise HTTPException(status_code=403, detail="Только владелец может удалить")
    db.delete(room)
    db.commit()
    return {"message": "Комната удалена"}

@app.post("/upload")
async def upload_file(file: UploadFile = File(...)):
    file_ext = file.filename.split(".")[-1]
    unique_name = f"{uuid.uuid4()}.{file_ext}"
    file_path = os.path.join(UPLOAD_DIR, unique_name)
    with open(file_path, "wb") as buffer:
        buffer.write(await file.read())
    return {"file_url": f"/uploads/{unique_name}", "filename": file.filename}

# ==========================================
# 🔥 КЛЮЧЕВОЙ БЛОК — WEBSOCKET С file_url
# ==========================================
@app.websocket("/ws/{room_id}")
async def websocket_endpoint(websocket: WebSocket, room_id: int):
    await websocket.accept()
    print(f"✅ [WS] Подключился к комнате {room_id}")
    
    if room_id not in rooms_connections:
        rooms_connections[room_id] = []
    rooms_connections[room_id].append(websocket)
    
    # 1. ЗАГРУЗКА ИСТОРИИ
    db = SessionLocal()
    try:
        if room_id == 0:
            history = db.query(Message.text, Message.created_at, Message.file_url, User.username)\
                .join(User, Message.user_id == User.id)\
                .filter(Message.room_id == None)\
                .order_by(Message.created_at.asc())\
                .limit(50).all()
        else:
            history = db.query(Message.text, Message.created_at, Message.file_url, User.username)\
                .join(User, Message.user_id == User.id)\
                .filter(Message.room_id == room_id)\
                .order_by(Message.created_at.asc())\
                .limit(50).all()
        
        for msg_text, created_at, file_url, username in history:
            await websocket.send_json({
                "type": "history",
                "username": username or "Аноним",
                "text": msg_text or "",
                "file_url": file_url,
                "created_at": created_at.isoformat() if created_at else None
            })
    except Exception as e:
        print(f"❌ [DB] Ошибка истории: {e}")
    finally:
        db.close()

    # 2. НОВЫЕ СООБЩЕНИЯ
    try:
        while True:
            data = await websocket.receive_json()
            username = data.get("username", "Аноним")
            text = data.get("text", "")
            file_url = data.get("file_url")  # 👈 ПОЛУЧАЕМ file_url
            
            print(f"📨 [WS] Получено: text='{text}', file_url={file_url}")
            
            # Сохраняем в БД
            db = SessionLocal()
            try:
                user = db.query(User).filter(User.username == username).first()
                user_id = user.id if user else None
                message_room_id = room_id if room_id != 0 else None
                
                new_message = Message(
                    room_id=message_room_id,
                    user_id=user_id,
                    text=text,
                    file_url=file_url  # 👈 СОХРАНЯЕМ file_url
                )
                db.add(new_message)
                db.commit()
            except Exception as e:
                print(f"❌ [DB] Ошибка: {e}")
                db.rollback()
            finally:
                db.close()
            
            # 🔥 РАССЫЛАЕМ ВСЕМ С file_url!
            
            disconnected = []
            for connection in rooms_connections[room_id]:
                try:
                    await connection.send_json({
                        "type": "message",
                        "username": username,
                        "text": text,
                        "file_url": file_url  # 👈 ПЕРЕДАЁМ file_url ВСЕМ!
                    })
                except Exception as e:
                    disconnected.append(connection)
            
            for client in disconnected:
                if client in rooms_connections[room_id]:
                    rooms_connections[room_id].remove(client)

    except WebSocketDisconnect:
        if websocket in rooms_connections.get(room_id, []):
            rooms_connections[room_id].remove(websocket)
    except Exception as e:
        print(f"💥 [WS] Ошибка: {e}")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
    