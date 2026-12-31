/* Serviço de catálogo: pragas da cana (guia) e vetores usados na identificação.
 * GET /api/catalogo          → lista com o guia de cada alvo
 * GET /api/catalogo/classes  → classes.json (vetores BioCLIP), gerado por services/aprendizado
 */
import { Hono } from "hono";
import alvos from "./data/alvos.json" with { type: "json" };
import classes from "./data/classes.json" with { type: "json" };

// "frases" só interessa ao gerador de vetores
const catalogo = alvos.map(({ frases, ...alvo }) => alvo);

const app = new Hono();
app.use(async (c, next) => { await next(); c.header("Cache-Control", "no-cache"); });
app.get("/api/catalogo", (c) => c.json(catalogo));
app.get("/api/catalogo/classes", (c) => c.json(classes));

export default app;
