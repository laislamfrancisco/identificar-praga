/* Serviço de feedback: confirmações dos usuários, usadas no aprendizado.
 * Armazenamento: Vercel Blob com acesso PRIVADO (OIDC + BLOB_STORE_ID, ou BLOB_READ_WRITE_TOKEN).
 */
import { put, list, get } from "@vercel/blob";
import { criarApp } from "./app.js";

export default criarApp({ put, list, get });
