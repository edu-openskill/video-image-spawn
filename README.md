# 무료 배치 이미지 생성 (Claude → Codex CLI)

Claude가 프롬프트를 만들고, **Codex CLI의 내장 `$imagegen`(gpt-image-2)** 로 이미지를 생성한다.
비용은 **ChatGPT 구독(Plus 이상) 사용량 한도 내**에서 소진되어 장당 API 과금이 없다.

## 전제조건
- Codex CLI 설치: `npm install -g @openai/codex`
- 로그인: `codex login` (ChatGPT **Plus 이상** — 무료 플랜은 이미지 생성 불가)

## 사용법
1. `prompts.json` 편집 — `[{ "name": "...", "prompt": "..." }, ...]`
   - `name` = 출력 파일명(`<name>.png`), 중복 불가
   - `prompt` = 이미지 설명 (Claude에게 "이런 이미지들 만들고 싶어"라고 하면 채워줌)
2. 실행:
   ```
   node batch-gen.mjs [promptsFile=prompts.json] [outDir=out]
   ```
   환경변수: `CONCURRENCY`(기본 2), `RETRIES`(기본 1)
3. 결과: `out/<name>.png` + `out/manifest.json`(상태·토큰·소요시간 기록)

## 동작 원리 / 메모
- 러너는 항목마다 `codex exec -C <out> -s workspace-write --skip-git-repo-check -` 를 spawn하고
  프롬프트를 **stdin**으로 넘긴다(따옴표 이스케이프 회피).
- image_gen은 먼저 `~/.codex/generated_images/<uuid>/`에 PNG를 만들고, codex가 요청한 파일명으로
  복사한다. 그래서 프롬프트에 "정확한 파일명 + 현재 디렉터리 + 다른 파일 만들지 말 것"을 지시한다.
- 구독 한도: image_gen은 일반 턴보다 한도를 3~5배 빨리 소모. 대량은 `CONCURRENCY` 낮게(2~3) +
  재시도로 처리하고, 아주 큰 작업은 나눠서 실행.

## Claude와 함께 쓰는 흐름
"이런 이미지들 만들어줘" → Claude가 정제된 프롬프트 N개를 `prompts.json`에 작성 →
`node batch-gen.mjs` → `out/`에 이미지. Claude=프롬프트 작가/오케스트레이터, Codex=무료 렌더러.

---

# YouTube 영상 분석 (Claude → Gemini CLI)

YouTube URL을 주면 **Gemini CLI**로 영상 "내용"을 분석해 구조화된 한국어 마크다운으로 저장한다.
**완전 무료**(개인 구글 계정 한도 내), API 키 불필요.

## 전제조건
- Gemini CLI 설치: `npm install -g @google/gemini-cli`
- 로그인: `gemini` 실행 후 개인 구글 계정 1회 로그인 (무료 Gemini Code Assist)

## 사용법
```
node analyze-video.mjs <url> [url2 ...]      # 단일/여러 개
node analyze-video.mjs --file videos.json    # 배치 ([{name?,url,focus?}] 또는 ["url",...])
node analyze-video.mjs <url> --focus "타임라인 위주"
```
환경변수: `CONCURRENCY`(기본 1), `RETRIES`(기본 1), `GEMINI_MODEL`(선택).
결과: `video-analysis/<videoId>.md` + `video-analysis/manifest.json`.

## ⚠️ 한계 (반드시 알 것)
- Gemini CLI는 **영상 프레임을 직접 보지 못함.** `web_fetch`로 **페이지(제목/설명/자막) 텍스트**를
  읽어 분석한다.
- → **"무슨 내용이냐"(발언·쟁점·메시지) = 신뢰 가능.** 뉴스/강의/리뷰/토크에 적합.
- → **"화면에 뭐가 보이냐 / 제작기법"은 추측**임(실제로 본 게 아님). 무음·시각 위주 영상엔 약함.
- 화면까지 진짜 분석이 필요하면 Gemini **API**(`fileData` youtube URL) 경로가 필요(무료 키 발급).
