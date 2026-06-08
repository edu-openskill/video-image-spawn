#!/usr/bin/env node
// 배치 이미지 생성기: prompts.json의 각 프롬프트를 Codex CLI($imagegen)로 렌더링.
// 비용은 ChatGPT 구독 한도 내에서 소진(장당 API 과금 없음).
//
// 사용법:
//   node batch-gen.mjs [promptsFile=prompts.json] [outDir=out]
// 환경변수:
//   CONCURRENCY  동시 실행 수 (기본 2, rate limit 회피용)
//   RETRIES      실패 시 재시도 횟수 (기본 1)

import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { constants } from "node:fs";
import { resolve, join } from "node:path";

const promptsFile = resolve(process.argv[2] ?? "prompts.json");
const outDir = resolve(process.argv[3] ?? "out");
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 2);
const RETRIES = Number(process.env.RETRIES ?? 1);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exists = (p) => access(p, constants.F_OK).then(() => true).catch(() => false);

// codex가 자유 파일명을 쓰지 않도록 정확한 경로/제약을 지시하는 프롬프트를 만든다.
function buildPrompt(name, prompt) {
  return [
    `Generate an image and save it as exactly "${name}.png" in the current working directory.`,
    `Do not create any other files. Do not create subdirectories.`,
    `Image description: ${prompt}`,
    `$imagegen`,
  ].join("\n");
}

// codex exec를 한 번 spawn. 프롬프트는 stdin으로 넘겨 따옴표 이스케이프 문제를 피한다.
function runCodex(promptText) {
  return new Promise((res) => {
    const args = [
      "exec",
      "-C", `"${outDir}"`,
      "-s", "workspace-write",
      "--skip-git-repo-check",
      "-", // 프롬프트를 stdin에서 읽음
    ];
    const child = spawn("codex", args, { shell: true });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => res({ code: -1, out, err: String(e) }));
    child.on("close", (code) => res({ code, out, err }));
    child.stdin.write(promptText);
    child.stdin.end();
  });
}

// 출력에서 사용 토큰 수를 파싱(있으면).
function parseTokens(text) {
  const m = text.match(/tokens used[\s\r\n]+([\d,]+)/i);
  return m ? Number(m[1].replace(/,/g, "")) : null;
}

async function generateOne(item) {
  const { name, prompt } = item;
  const target = join(outDir, `${name}.png`);
  const promptText = buildPrompt(name, prompt);

  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    if (attempt > 0) {
      const backoff = 2000 * 2 ** (attempt - 1);
      console.log(`  ↻ ${name}: 재시도 ${attempt}/${RETRIES} (${backoff}ms 대기)`);
      await sleep(backoff);
    }
    const started = Date.now();
    const { code, out, err } = await runCodex(promptText);
    const ms = Date.now() - started;
    const ok = code === 0 && (await exists(target));
    if (ok) {
      console.log(`  ✓ ${name} (${(ms / 1000).toFixed(1)}s)`);
      return { name, prompt, status: "success", file: target, ms, tokens: parseTokens(out + err), attempts: attempt + 1 };
    }
    console.log(`  ✗ ${name}: exit=${code}, 파일존재=${await exists(target)}`);
    if (attempt === RETRIES) {
      return { name, prompt, status: "failed", file: null, ms, error: (err || out).slice(-500), attempts: attempt + 1 };
    }
  }
}

// 동시성 제한 풀.
async function runPool(items, limit, worker) {
  const results = new Array(items.length);
  let i = 0;
  async function next() {
    const idx = i++;
    if (idx >= items.length) return;
    results[idx] = await worker(items[idx], idx);
    return next();
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, next));
  return results;
}

async function main() {
  let items;
  try {
    items = JSON.parse(await readFile(promptsFile, "utf8"));
  } catch (e) {
    console.error(`프롬프트 파일을 읽지 못함: ${promptsFile}\n${e.message}`);
    process.exit(1);
  }
  if (!Array.isArray(items) || items.length === 0) {
    console.error("prompts.json은 [{name, prompt}, ...] 형태의 비어있지 않은 배열이어야 함");
    process.exit(1);
  }
  // 검증: name/prompt 필수, name 중복 금지
  const seen = new Set();
  for (const [idx, it] of items.entries()) {
    if (!it?.name || !it?.prompt) {
      console.error(`항목 ${idx}: name과 prompt가 모두 필요함`);
      process.exit(1);
    }
    if (seen.has(it.name)) {
      console.error(`중복된 name: ${it.name}`);
      process.exit(1);
    }
    seen.add(it.name);
  }

  await mkdir(outDir, { recursive: true });
  console.log(`이미지 ${items.length}장 생성 시작 → ${outDir} (동시성 ${CONCURRENCY}, 재시도 ${RETRIES})\n`);

  const t0 = Date.now();
  const results = await runPool(items, CONCURRENCY, generateOne);
  const totalMs = Date.now() - t0;

  const manifestPath = join(outDir, "manifest.json");
  await writeFile(manifestPath, JSON.stringify({ generatedAt: new Date().toISOString(), totalMs, results }, null, 2));

  const ok = results.filter((r) => r.status === "success").length;
  const fail = results.length - ok;
  console.log(`\n완료: 성공 ${ok} / 실패 ${fail} (총 ${(totalMs / 1000).toFixed(1)}s)`);
  console.log(`매니페스트: ${manifestPath}`);
  if (fail > 0) process.exit(2);
}

main();
