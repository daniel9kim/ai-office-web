# AI 비서실 대시보드 (Public · GitHub Pages)

피클AI·메타 뮤즈와 대화하는 화면입니다. 이 폴더가 `ai-office-web` 저장소의 루트가 됩니다.

```
index.html      로그인 게이트 + 탭 2개
styles.css      반응형 (390px 모바일 ~ 데스크톱)
config.js       공개 값 2개만 (클라이언트 ID · 릴레이 주소)
render.js       말풍선 렌더링 (3인 구분 · 회의 배지 · 중계문 접기)
app.js          로그인 · 폴링 · 보내기 · 정리/되돌리기
demo-room.html  디자인 확인용 목업 (실제 데이터 없음)
preview-390.html 390px 미리보기 (위 두 화면을 나란히)
```

## 1. config.js 채우기

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "<Google OAuth 웹 클라이언트 ID>",
  RELAY_BASE_URL: "https://<render 서비스>.onrender.com"
};
```

**비밀값은 여기에 넣지 않습니다.** 공용 키(`RELAY_SHARED_KEY`)는 서버 환경변수에만 있고,
이 사이트는 로그인으로 받은 세션 토큰(Bearer)만 씁니다.

## 2. Google Cloud 설정

- OAuth 클라이언트(웹 애플리케이션)의 **승인된 JavaScript 출처**에
  `https://<아이디>.github.io` 를 추가합니다(로컬 테스트는 `http://localhost:8000`).
- 릴레이의 `GOOGLE_CLIENT_ID`와 같은 값을 씁니다.

## 3. GitHub Pages

저장소 Settings → Pages → Source `Deploy from a branch` → `main` / `/(root)`.
공개 저장소여도 소스만 공개될 뿐 키·이메일은 들어 있지 않습니다(`noindex` 설정).

## 화면 동작

**비서실 지시 탭**
- 대상(피클AI / 메타 뮤즈) 선택 → 한 번 묻고 한 번 답합니다.
- 25초마다 확인하고, 답이 오면 화면에 띄우는 즉시 `ack`를 보냅니다.

**에이전트 채팅방 탭**
- 28초마다 피드를 동기화합니다(탭을 열 때·보낸 직후에도 한 번).
- 입력창 위 토글: `💬 1회 질문` / `🤝 자동 회의`.
- 회의를 켜면 `4턴 / 6턴 / 8턴` 알약(기본 4턴)이 뜨고, 고른 값이 `meeting_turns`로 전송됩니다.
  선택은 `sessionStorage`에 남고, 안내 문구·placeholder도 턴 수에 맞춰 바뀝니다.
- `정리` / `되돌리기`는 **화면에서만** 적용됩니다(최근 12개·중계문 접기 ↔ 복구). 서버 기록은 그대로입니다.

**3인 구분**

| 사람 | 위치 | 색 |
|---|---|---|
| 나 | 오른쪽 | 노랑 `#FEE500` |
| 피클AI | 왼쪽 | 민트 `#D5F2E3` |
| 메타 뮤즈 | 왼쪽 | 연보라 `#E5DEFA` |

- 1턴 머리말 `[자동 회의 n/m] 주제: …`는 떼고 주제 원문만 보여 줍니다.
- 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지로 접습니다 —
  `🤝 회의 2/4 · 피클AI에게 전달 중` / `… 응답 도착`.
- 메시지마다 `회의 n/N` 배지, 상태줄에는 `다음 답변을 기다려요`.

## 세션

- 세션 토큰은 **`sessionStorage`에만** 저장합니다(탭을 닫으면 사라짐).
- 만료(24시간)되었거나 서버가 401을 주면 세션을 지우고 로그인 화면으로 돌아갑니다.
- 429를 받으면 `Retry-After`만큼 기다리라고 안내합니다.

## 로컬 확인

```bash
python3 -m http.server 8000      # 이 폴더에서
# 브라우저에서 http://localhost:8000/preview-390.html  (390px 두 화면)
#                http://localhost:8000/index.html        (실제 앱)
```
