const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}
function clean(value, max = 500) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function validEmail(value) {
  return !value || /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(value);
}
function secureHeaders(response) {
  const h = new Headers(response.headers);
  h.set("x-content-type-options", "nosniff");
  h.set("referrer-policy", "strict-origin-when-cross-origin");
  h.set("x-frame-options", "DENY");
  h.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: h });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-allow-headers": "content-type", "access-control-max-age": "86400" } });
    try {
      if (url.pathname === "/api/health" && request.method === "GET") {
        const db = await env.DB.prepare("SELECT 1 AS ok").first();
        return secureHeaders(json({ ok: db?.ok === 1, service: "peers-school-api", version: "0.1.0" }));
      }

      if (url.pathname === "/api/public/content" && request.method === "GET") {
        const [content, campuses, gallery, news, faqs] = await Promise.all([
          env.DB.prepare("SELECT content_key, content_json, updated_at FROM site_content").all(),
          env.DB.prepare("SELECT id,name,location,phone,email,description,image_url FROM campuses WHERE is_active=1 ORDER BY sort_order,name").all(),
          env.DB.prepare("SELECT id,title,category,image_url,alt_text FROM gallery_items WHERE is_published=1 ORDER BY sort_order,created_at DESC LIMIT 80").all(),
          env.DB.prepare("SELECT id,title,summary,item_type,image_url,event_date,created_at FROM news_events WHERE is_published=1 ORDER BY COALESCE(event_date,created_at) DESC LIMIT 30").all(),
          env.DB.prepare("SELECT id,question,answer,category FROM chatbot_faqs WHERE is_published=1 ORDER BY sort_order LIMIT 100").all()
        ]);
        const settings = Object.fromEntries((content.results || []).map(row => {
          try { return [row.content_key, JSON.parse(row.content_json)]; } catch { return [row.content_key, null]; }
        }));
        return secureHeaders(json({ settings, campuses: campuses.results || [], gallery: gallery.results || [], news: news.results || [], faqs: faqs.results || [] }));
      }

      if (url.pathname === "/api/analytics/visit" && request.method === "POST") {
        const body = await request.json();
        const visitKey = clean(body.visitKey, 80);
        const page = clean(body.page, 180) || "/";
        if (!/^[a-zA-Z0-9_-]{12,80}$/.test(visitKey) || !page.startsWith("/") || page.startsWith("//")) return secureHeaders(json({ error: "Invalid visit event." }, 400));
        const referrer = request.headers.get("referer");
        let refHost = "";
        try { refHost = referrer ? new URL(referrer).hostname.slice(0, 120) : ""; } catch {}
        const country = clean(request.headers.get("cf-ipcountry"), 2);
        await env.DB.prepare("INSERT INTO visitor_events (visit_key,page_path,referrer_host,country_code) VALUES (?,?,?,?)").bind(visitKey,page,refHost,country).run();
        return secureHeaders(json({ recorded: true }, 201));
      }

      if (url.pathname === "/api/enquiries" && request.method === "POST") {
        const body = await request.json();
        const parent = clean(body.parentName, 120);
        const phone = clean(body.phone, 40);
        const email = clean(body.email, 160);
        const campus = clean(body.campus, 80);
        const learner = clean(body.learnerName, 120);
        const learnerClass = clean(body.learnerClass, 80);
        const message = clean(body.message, 1500);
        if (parent.length < 2 || phone.length < 7 || !validEmail(email)) return secureHeaders(json({ error: "Please provide a valid name, phone number and email address." }, 400));
        const id = crypto.randomUUID();
        await env.DB.prepare("INSERT INTO admissions_enquiries (id,parent_name,phone,email,campus,learner_name,learner_class,message) VALUES (?,?,?,?,?,?,?,?)").bind(id,parent,phone,email,campus,learner,learnerClass,message).run();
        return secureHeaders(json({ received: true, reference: id }, 201));
      }

      return secureHeaders(json({ error: "Not found" }, 404));
    } catch (error) {
      return secureHeaders(json({ error: "The service could not complete this request." }, 500));
    }
  }
};
