const fs = require("node:fs");
const path = require("node:path");

function env(key) {
  const p = path.resolve(__dirname, "..", ".env");
  const linha = fs.readFileSync(p, "utf8").split(/\r?\n/).find((l) => l.startsWith(key + "="));
  if (!linha) return "";
  return linha.slice(key.length + 1).trim().replace(/^["']|["']$/g, "");
}

const SUPABASE_URL = env("VITE_SUPABASE_URL").replace(/\/$/, "");
const ANON = env("VITE_SUPABASE_ANON_KEY");
const EMAIL = env("E2E_LIVE_EMAIL");
const PASSWORD = env("E2E_LIVE_PASSWORD");
const FN = `${SUPABASE_URL}/functions/v1/extrair-romaneio-rota`;

(async () => {
  console.log("URL:", FN);
  console.log("Email E2E:", EMAIL ? "presente" : "ausente");

  const opt = await fetch(FN, { method: "OPTIONS" });
  console.log(`\n[1] OPTIONS -> ${opt.status} (esperado 204/200)`);

  const semAuth = await fetch(FN, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ imagens: [] }),
  });
  console.log(`\n[2] POST sem auth -> ${semAuth.status} (esperado 401)`);
  console.log("    body:", (await semAuth.text()).slice(0, 200));

  if (!EMAIL || !PASSWORD) {
    console.log("\nSem E2E_LIVE_EMAIL/PASSWORD no .env — pulando testes autenticados.");
    return;
  }

  const login = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: ANON },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  const loginJson = await login.json();
  const token = loginJson.access_token;
  console.log(`\n[3] Login -> ${login.status} (token ${token ? "OK" : "FALHOU"})`);
  if (!token) {
    console.log("    body:", JSON.stringify(loginJson).slice(0, 300));
    return;
  }

  const semImagens = await fetch(FN, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: ANON },
    body: JSON.stringify({}),
  });
  console.log(`\n[4] POST auth body={} -> ${semImagens.status} (esperado 400)`);
  console.log("    body:", (await semImagens.text()).slice(0, 300));

  const vazio = await fetch(FN, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: ANON },
    body: JSON.stringify({ imagens: [] }),
  });
  console.log(`\n[5] POST auth imagens=[] -> ${vazio.status} (esperado 400)`);
  console.log("    body:", (await vazio.text()).slice(0, 300));

  // 1x1 PNG — exercita o caminho de IA multimodal (provedor/secrets).
  const png1x1 =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const comImg = await fetch(FN, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: ANON },
    body: JSON.stringify({ imagens: [png1x1] }),
  });
  console.log(`\n[6] POST auth imagem 1x1 -> ${comImg.status} (200 = IA ok / 503 = sem chave)`);
  console.log("    body:", (await comImg.text()).slice(0, 500));
})().catch((e) => {
  console.error("ERRO:", e.message);
  process.exit(1);
});
