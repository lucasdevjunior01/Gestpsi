from datetime import datetime, timedelta, timezone
from hashlib import sha256
from hmac import compare_digest, new as hmac_new
from json import dumps, loads
from os import getenv
from secrets import token_urlsafe
from time import monotonic, time
from urllib.request import Request as UrlRequest, urlopen
from typing import Optional

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Cookie, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.exc import OperationalError
from sqlmodel import Field as SqlField, Session, SQLModel, create_engine, select

APP_DIR = __import__('pathlib').Path(__file__).parent
DATABASE_URL = getenv('DATABASE_URL', f'sqlite:///{APP_DIR / "gestpsi.db"}')
SESSION_SECRET = getenv('SESSION_SECRET')
APP_ENV = getenv('APP_ENV', 'development').lower()
if not SESSION_SECRET and APP_ENV != 'production':
    SESSION_SECRET = token_urlsafe(32)
if not SESSION_SECRET or len(SESSION_SECRET) < 32:
    raise RuntimeError('Defina SESSION_SECRET com pelo menos 32 caracteres.')

COOKIE_SECURE = getenv('COOKIE_SECURE', 'false').lower() == 'true'
SESSION_TTL = timedelta(hours=8)
password_hasher = PasswordHasher()
login_attempts: dict[str, tuple[int, float]] = {}
MAX_LOGIN_ATTEMPTS = 5
LOCKOUT_SECONDS = 300
engine = create_engine(DATABASE_URL, connect_args={'check_same_thread': False} if DATABASE_URL.startswith('sqlite') else {})
app = FastAPI(title='GestorPsi API', version='1.0.0')
app.add_middleware(CORSMiddleware, allow_origins=['http://localhost:8000', 'http://127.0.0.1:8000'], allow_credentials=True, allow_methods=['GET', 'POST'], allow_headers=['Content-Type', 'X-CSRF-Token'])

@app.middleware('http')
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['X-Frame-Options'] = 'DENY'
    response.headers['Referrer-Policy'] = 'strict-origin-when-cross-origin'
    response.headers['Permissions-Policy'] = 'camera=(), microphone=(), geolocation=()'
    if request.url.path.startswith('/api/'):
        response.headers['Cache-Control'] = 'no-store'
    if request.url.scheme == 'https':
        response.headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains'
    return response

class User(SQLModel, table=True):
    id: Optional[int] = SqlField(default=None, primary_key=True)
    email: str = SqlField(index=True, unique=True)
    name: str
    password_hash: str
    created_at: datetime = SqlField(default_factory=lambda: datetime.now(timezone.utc))

class AuthPayload(BaseModel):
    name: str = Field(default='', min_length=2, max_length=80)
    email: EmailStr
    password: str = Field(min_length=12, max_length=128)

class LoginPayload(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)

class ReportPayload(BaseModel):
    patient_name: str = Field(min_length=2, max_length=120)
    observations: str = Field(min_length=20, max_length=10000)
    period: str = Field(min_length=2, max_length=80)

def generate_with_ai(payload: ReportPayload) -> str:
    provider = getenv('AI_PROVIDER', 'disabled').lower()
    if provider == 'disabled':
        return 'Rascunho seguro gerado a partir dos dados fornecidos. Revise e valide todo o texto antes de anexar ao prontuario. Este sistema nao realiza diagnostico.'
    if provider != 'openai':
        raise HTTPException(status_code=500, detail='AI_PROVIDER invalido.')
    api_key = getenv('AI_API_KEY')
    model = getenv('AI_MODEL', 'gpt-4o-mini')
    if not api_key:
        raise HTTPException(status_code=500, detail='AI_API_KEY nao configurada.')
    prompt = f'Paciente: {payload.patient_name}\nPeriodo: {payload.period}\nObservacoes: {payload.observations}'
    body = dumps({'model': model, 'temperature': 0.2, 'messages': [
        {'role': 'system', 'content': 'Voce organiza observacoes clinicas em um rascunho objetivo, sem diagnosticar, inventar fatos ou prescrever condutas. Use linguagem profissional em portugues do Brasil e sinalize lacunas.'},
        {'role': 'user', 'content': prompt}
    ]}).encode()
    request = UrlRequest('https://api.openai.com/v1/chat/completions', data=body, headers={'Authorization': f'Bearer {api_key}', 'Content-Type': 'application/json'}, method='POST')
    try:
        with urlopen(request, timeout=30) as result:
            data = loads(result.read())
        return data['choices'][0]['message']['content']
    except Exception as error:
        raise HTTPException(status_code=502, detail='O provedor de IA nao respondeu. Tente novamente.') from error

@app.on_event('startup')
def startup():
    SQLModel.metadata.create_all(engine)

def csrf_token(session_id: str) -> str:
    return sha256(f'{SESSION_SECRET}:{session_id}'.encode()).hexdigest()

def session_signature(user_id: int, session_id: str) -> str:
    return hmac_new(SESSION_SECRET.encode(), f'{user_id}:{session_id}'.encode(), 'sha256').hexdigest()

def set_session(response: Response, user_id: int):
    session_id = token_urlsafe(32)
    issued_at = int(time())
    signature = session_signature(user_id, f'{session_id}:{issued_at}')
    response.set_cookie('gestorpsi_session', f'{user_id}:{session_id}:{issued_at}:{signature}', httponly=True, secure=COOKIE_SECURE, samesite='lax', max_age=int(SESSION_TTL.total_seconds()), path='/')
    response.set_cookie('gestorpsi_csrf', csrf_token(session_id), httponly=False, secure=COOKIE_SECURE, samesite='lax', max_age=int(SESSION_TTL.total_seconds()), path='/')

def current_user(session_cookie: Optional[str]) -> User:
    if not session_cookie or session_cookie.count(':') != 3:
        raise HTTPException(status_code=401, detail='Sessao expirada.')
    user_id, session_id, issued_at, signature = session_cookie.split(':')
    if not user_id.isdigit() or not issued_at.isdigit():
        raise HTTPException(status_code=401, detail='Sessao invalida.')
    if time() - int(issued_at) > SESSION_TTL.total_seconds() or time() < int(issued_at):
        raise HTTPException(status_code=401, detail='Sessao expirada.')
    if not compare_digest(signature, session_signature(int(user_id), f'{session_id}:{issued_at}')):
        raise HTTPException(status_code=401, detail='Sessao invalida.')
    with Session(engine) as session:
        user = session.get(User, int(user_id))
    if not user:
        raise HTTPException(status_code=401, detail='Sessao invalida.')
    return user

def require_csrf(request: Request, csrf_cookie: Optional[str]):
    if request.headers.get('X-CSRF-Token') != csrf_cookie:
        raise HTTPException(status_code=403, detail='Token CSRF invalido.')

@app.get('/')
def index():
    return FileResponse(APP_DIR / 'index.html')

@app.get('/api/health')
def health():
    try:
        with Session(engine) as session:
            session.exec(select(User).limit(1)).first()
        return {'status': 'ok'}
    except OperationalError as error:
        raise HTTPException(status_code=503, detail='Banco de dados indisponível.') from error

@app.post('/api/auth/register')
def register(payload: AuthPayload, response: Response):
    try:
        with Session(engine) as session:
            if session.exec(select(User).where(User.email == payload.email.lower())).first():
                raise HTTPException(status_code=409, detail='Este e-mail ja esta cadastrado.')
            user = User(email=payload.email.lower(), name=payload.name.strip(), password_hash=password_hasher.hash(payload.password))
            session.add(user)
            session.commit()
            session.refresh(user)
            set_session(response, user.id)
            return {'id': user.id, 'name': user.name, 'email': user.email}
    except OperationalError as error:
        raise HTTPException(status_code=503, detail='O banco de dados esta sem permissao de escrita. Verifique o arquivo gestpsi.db.') from error

@app.post('/api/auth/login')
def login(payload: LoginPayload, response: Response, request: Request):
    client_key = request.client.host if request.client else 'unknown'
    attempts, locked_until = login_attempts.get(client_key, (0, 0))
    if locked_until > monotonic():
        raise HTTPException(status_code=429, detail='Muitas tentativas. Aguarde alguns minutos.')
    try:
        with Session(engine) as session:
            user = session.exec(select(User).where(User.email == payload.email.lower())).first()
    except OperationalError as error:
        raise HTTPException(status_code=503, detail='Não foi possível acessar o banco de dados.') from error
    if not user:
        login_attempts[client_key] = (attempts + 1, monotonic() + LOCKOUT_SECONDS if attempts + 1 >= MAX_LOGIN_ATTEMPTS else 0)
        raise HTTPException(status_code=401, detail='E-mail ou senha invalidos.')
    try:
        password_hasher.verify(user.password_hash, payload.password)
    except VerifyMismatchError:
        login_attempts[client_key] = (attempts + 1, monotonic() + LOCKOUT_SECONDS if attempts + 1 >= MAX_LOGIN_ATTEMPTS else 0)
        raise HTTPException(status_code=401, detail='E-mail ou senha invalidos.')
    login_attempts.pop(client_key, None)
    set_session(response, user.id)
    return {'id': user.id, 'name': user.name, 'email': user.email}

@app.post('/api/auth/logout')
def logout(response: Response):
    response.delete_cookie('gestorpsi_session', path='/')
    response.delete_cookie('gestorpsi_csrf', path='/')
    return {'ok': True}

@app.get('/api/auth/me')
def me(gestorpsi_session: Optional[str] = Cookie(default=None)):
    user = current_user(gestorpsi_session)
    return {'id': user.id, 'name': user.name, 'email': user.email}

@app.post('/api/reports/generate')
def generate_report(payload: ReportPayload, request: Request, response: Response, gestorpsi_session: Optional[str] = Cookie(default=None), gestorpsi_csrf: Optional[str] = Cookie(default=None)):
    current_user(gestorpsi_session)
    require_csrf(request, gestorpsi_csrf)
    return {'title': f'Relatorio clinico - {payload.patient_name}', 'content': generate_with_ai(payload), 'period': payload.period, 'review_required': True}

app.mount('/', StaticFiles(directory=APP_DIR, html=True), name='static')

if __name__ == '__main__':
    import uvicorn
    uvicorn.run(app, host='127.0.0.1', port=int(getenv('PORT', '8000')), reload=False)
