// Webhook da Stripe -> atualiza public.subscricoes (estado do plano de cada professor)
// Sem JWT (chamado pela Stripe). A assinatura é verificada com o segredo guardado em public.config_privada.
import { createClient } from "npm:@supabase/supabase-js@2";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

let segredoCache: string | null = null;
async function segredoWebhook(): Promise<string | null> {
  if (segredoCache) return segredoCache;
  const env = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  if (env) return (segredoCache = env);
  const { data } = await supabase.from("config_privada").select("valor").eq("chave", "stripe_webhook_secret").maybeSingle();
  return (segredoCache = data?.valor ?? null);
}

function hex(buf: ArrayBuffer) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function iguais(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function assinaturaValida(payload: string, header: string, segredo: string) {
  const partes = Object.fromEntries(header.split(",").map((p) => p.split("=", 2)).filter((p) => p.length === 2).map(([k, v]) => [k, v]));
  const t = partes["t"];
  const v1s = header.split(",").filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!t || !v1s.length) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 600) return false; // tolerância 10 min
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const esperado = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${payload}`)));
  return v1s.some((v) => iguais(v, esperado));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIA = 86400;

function fimPeriodo(sub: any): number | null {
  const v = sub?.current_period_end ?? sub?.items?.data?.[0]?.current_period_end;
  return typeof v === "number" ? v : null;
}

function inicioPeriodo(sub: any): number | null {
  const v = sub?.current_period_start ?? sub?.items?.data?.[0]?.current_period_start;
  return typeof v === "number" ? v : null;
}

async function userIdPorEmail(email?: string | null): Promise<string | null> {
  if (!email) return null;
  const { data } = await supabase.from("profiles").select("id").ilike("email", email).maybeSingle();
  return data?.id ?? null;
}

async function gravar(userId: string, campos: Record<string, unknown>) {
  const { error } = await supabase.from("subscricoes").upsert({ user_id: userId, ...campos, atualizado_em: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) throw error;
}

async function atualizarPorSubscricao(sub: any) {
  const ativo = ["active", "trialing", "past_due"].includes(sub.status);
  const fim = fimPeriodo(sub);
  const campos: Record<string, unknown> = {
    ativo,
    estado: sub.cancel_at_period_end && ativo ? "cancela_no_fim" : sub.status,
    stripe_subscription_id: sub.id,
    stripe_customer_id: typeof sub.customer === "string" ? sub.customer : sub.customer?.id,
    // margem de 3 dias para a renovação chegar; com pagamento em atraso, só 7 dias a partir do início do período
    plano_ate: sub.status === "past_due" && inicioPeriodo(sub)
      ? new Date((inicioPeriodo(sub)! + 7 * DIA) * 1000).toISOString()
      : fim ? new Date((fim + 3 * DIA) * 1000).toISOString() : null,
  };
  let userId: string | null = sub.metadata?.user_id && UUID.test(sub.metadata.user_id) ? sub.metadata.user_id : null;
  if (!userId) {
    const { data } = await supabase.from("subscricoes").select("user_id")
      .or(`stripe_subscription_id.eq.${sub.id},stripe_customer_id.eq.${campos.stripe_customer_id}`).limit(1).maybeSingle();
    userId = data?.user_id ?? null;
  }
  if (!userId) return "sem_utilizador";
  await gravar(userId, campos);
  return "ok";
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Método não permitido", { status: 405 });
  const segredo = await segredoWebhook();
  if (!segredo) return new Response("Webhook não configurado", { status: 500 });
  const payload = await req.text();
  const sig = req.headers.get("stripe-signature") ?? "";
  if (!(await assinaturaValida(payload, sig, segredo))) return new Response("Assinatura inválida", { status: 400 });

  let evento: any;
  try { evento = JSON.parse(payload); } catch { return new Response("JSON inválido", { status: 400 }); }
  const obj = evento?.data?.object ?? {};

  try {
    let resultado = "ignorado";
    switch (evento.type) {
      case "checkout.session.completed": {
        if (obj.mode !== "subscription") break;
        let userId: string | null = obj.client_reference_id && UUID.test(obj.client_reference_id) ? obj.client_reference_id : null;
        if (!userId) userId = await userIdPorEmail(obj.customer_details?.email ?? obj.customer_email);
        if (!userId) { resultado = "sem_utilizador"; break; }
        const pago = obj.payment_status === "paid" || obj.payment_status === "no_payment_required";
        await gravar(userId, {
          ativo: pago,
          estado: pago ? "active" : "incomplete",
          stripe_customer_id: obj.customer ?? null,
          stripe_subscription_id: obj.subscription ?? null,
          // provisório até chegar customer.subscription.* com a data real
          // (no_payment_required = período experimental de 14 dias)
          plano_ate: new Date(Date.now() + (obj.payment_status === "paid" ? 35 : 17) * DIA * 1000).toISOString(),
          email: obj.customer_details?.email ?? null,
        });
        resultado = "ok";
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
      case "customer.subscription.paused":
      case "customer.subscription.resumed": {
        resultado = await atualizarPorSubscricao(obj);
        // A subscrição pode chegar antes do checkout: pedir à Stripe para reenviar mais tarde (só na 1.ª hora)
        if (resultado === "sem_utilizador" && Date.now() / 1000 - (evento.created ?? 0) < 3600) {
          return new Response("Utilizador ainda não associado", { status: 409 });
        }
        break;
      }
    }
    console.log(JSON.stringify({ evento: evento.type, id: evento.id, resultado }));
    return new Response(JSON.stringify({ recebido: true, resultado }), { headers: { "Content-Type": "application/json" } });
  } catch (e) {
    console.error("Erro no webhook", evento?.type, e);
    return new Response("Erro interno", { status: 500 }); // a Stripe volta a tentar
  }
});
