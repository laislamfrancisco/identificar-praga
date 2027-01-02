# -*- coding: utf-8 -*-
"""Serviço de aprendizado: gera services/catalogo/data/classes.json (vetores BioCLIP da cana).

O modelo de imagem (.onnx) não muda: só o vetor de cada alvo de alvos.json, que é a média
dos vetores das suas frases.

Uso:
  pip install -r requirements.txt
  python aprender.py              # só texto (zero-shot)
  python aprender.py --aprender   # ajusta com as confirmações dos usuários (precisa de FEEDBACK_ADMIN_KEY)
  python aprender.py --aprender --nova-especie "Gafanhoto" --cientifico "Schistocerca" --tipo praga
                                  # cadastra a espécie e aproveita as respostas "Outra" com esse nome
Depois: git commit + push de classes.json (e de alvos.json, se houver espécie nova).
"""

import argparse
import json
import os
import re
import unicodedata
import urllib.parse
import urllib.request
from collections import Counter
from datetime import date

import open_clip
import torch
from PIL import Image, ImageOps

AQUI = os.path.dirname(os.path.abspath(__file__))
CATALOGO = os.path.join(AQUI, "..", "catalogo", "data")
DADOS = os.path.join(AQUI, "dados_feedback")   # cache local das fotos (fora do git)
NOME_MODELO = "hf-hub:imageomics/bioclip"
MIN_FOTOS = 10

# Calibrados com 215 fotos reais (docs/ARQUITETURA.md): com a escala 100 do CLIP o modelo erra com confiança alta demais.
ESCALA = 40.0
CONFIANCA_MINIMA = 0.50

TIPOS = ("praga", "doença", "benéfico")
GUIA_PENDENTE = "Guia em elaboração. Consulte um engenheiro agrônomo."


def slug(texto):
    """'Percevejo-verde ' e 'percevejo verde' -> 'percevejo-verde' (mesmo formato dos ids)."""
    sem_acento = unicodedata.normalize("NFKD", texto or "").encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", sem_acento.lower()).strip("-")


def indice_nomes(alvos):
    """Nome popular, nome científico ou id -> id: liga as respostas 'Outra' a alvos cadastrados depois."""
    nomes = {}
    for a in alvos:
        for n in (a["id"], a["nome"], a["cientifico"]):
            if slug(n):
                nomes.setdefault(slug(n), a["id"])
    return nomes


def cadastrar(alvos, nome, cientifico, tipo):
    """Inclui a espécie em alvos (na memória). Devolve o novo alvo, ou None se já existir."""
    nome, cientifico = " ".join(nome.split()), " ".join((cientifico or "").split())
    novo_id = slug(nome)
    if not novo_id or novo_id == "outra" or len(novo_id) > 60:
        raise SystemExit("Nome da nova espécie inválido.")
    if not cientifico:
        raise SystemExit("Informe o nome científico da nova espécie: é por ele que o modelo a reconhece.")
    nomes = indice_nomes(alvos)
    existente = nomes.get(novo_id) or nomes.get(slug(cientifico))
    if existente:
        print(f"Espécie já cadastrada: {existente}")
        return None
    novo = {
        "id": novo_id, "nome": nome, "cientifico": cientifico, "tipo": tipo,
        "frases": [f"a photo of {cientifico}"],
        "guia": {c: GUIA_PENDENTE for c in ("reconhecer", "danos", "quando", "manejo")},
    }
    alvos.append(novo)
    return novo


def gravar_novo_alvo(caminho, novo):
    """Acrescenta no fim de alvos.json sem reformatar o resto do arquivo."""
    with open(caminho, encoding="utf-8") as f:
        texto = f.read().rstrip()
    bloco = "\n".join("  " + linha for linha in json.dumps(novo, ensure_ascii=False, indent=2).splitlines())
    with open(caminho, "w", encoding="utf-8", newline="\n") as f:
        f.write(texto[:-1].rstrip() + ",\n" + bloco + "\n]\n")


def baixar_feedback(ids, nomes, url_app, chave):
    """Baixa registros + fotos via GET /api/feedback. Devolve [(caminho, idx_classe)] e Counter dos 'outra'."""
    base = url_app.rstrip("/") + "/api/feedback"

    def get(arquivo=None):
        url = base + ("?" + urllib.parse.urlencode({"arquivo": arquivo}) if arquivo else "")
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {chave}"})
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.read()

    lista = json.loads(get())["registros"]          # pathnames: feedback-cana/AAAA-MM-DD/<uuid>.json
    os.makedirs(DADOS, exist_ok=True)
    idx = {n: i for i, n in enumerate(ids)}
    exemplos, outros, ignorados = [], Counter(), Counter()
    for caminho in lista:
        nome_local = os.path.join(DADOS, caminho.rsplit("/", 2)[-2] + "_" + caminho.rsplit("/", 1)[-1])
        if os.path.exists(nome_local):
            with open(nome_local, encoding="utf-8") as f:
                reg = json.load(f)
        else:
            reg = json.loads(get(caminho))
            with open(nome_local, "w", encoding="utf-8") as f:
                json.dump(reg, f, ensure_ascii=False)
        correto = reg.get("correto")
        if correto == "outra":
            correto = nomes.get(slug(reg.get("outro")), "outra")   # a espécie pode ter sido cadastrada depois
        if correto == "outra":
            outros[(reg.get("outro") or "?").strip().lower()] += 1
            continue
        if correto not in idx:
            ignorados[correto] += 1          # alvo removido do catálogo
            continue
        foto = nome_local[:-5] + ".jpg"
        if not os.path.exists(foto):
            with open(foto, "wb") as f:
                f.write(get(reg["foto"]))
        exemplos.append((foto, idx[correto]))
    print(f"Registros: {len(lista)} · com classe válida: {len(exemplos)} · 'outra': {sum(outros.values())}")
    if ignorados:
        print("  Ignorados (classe não existe mais):", dict(ignorados))
    return exemplos, outros


@torch.no_grad()
def embeddings_imagens(modelo, preprocess, caminhos, lote=16):
    saida = []
    for i in range(0, len(caminhos), lote):
        x = torch.stack([preprocess(ImageOps.exif_transpose(Image.open(c)).convert("RGB")) for c in caminhos[i:i + lote]])
        e = modelo.encode_image(x)
        saida.append(e / e.norm(dim=-1, keepdim=True))
    return torch.cat(saida)


def treinar(W0, X, y, lam, passos=300):
    """Ajusta os vetores das classes (mesmo formato do app), preso aos vetores de texto por lam."""
    W = W0.clone().requires_grad_(True)
    opt = torch.optim.Adam([W], lr=1e-4)
    for _ in range(passos):
        opt.zero_grad()
        perda = torch.nn.functional.cross_entropy(ESCALA * X @ W.T, y) + lam * ((W - W0) ** 2).sum()
        perda.backward()
        opt.step()
    W = W.detach()
    return W / W.norm(dim=-1, keepdim=True)


def acuracia(W, X, y):
    return float(((X @ W.T).argmax(1) == y).float().mean())


def aprender(modelo, preprocess, W0, ids, nomes, url_app, chave, novo_id=None):
    exemplos, outros = baixar_feedback(ids, nomes, url_app, chave)
    if novo_id:
        n = sum(ids[k] == novo_id for _, k in exemplos)
        print(f"Fotos ligadas à nova espécie {novo_id}: {n}")
        if n == 0:
            print("::warning::Nenhuma resposta 'Outra' tem esse nome. Use o nome popular igual ao digitado no app.")
    if outros:
        print(f"{sum(outros.values())} fotos 'Outra' sem espécie cadastrada não foram usadas. Para incluí-las, informe a nova espécie.")
    # No GitHub Actions o log é público: o texto digitado pelos usuários não pode aparecer
    if outros and not os.environ.get("GITHUB_ACTIONS"):
        print("Respostas 'outra' (candidatas a novos alvos em alvos.json):")
        for nome, n in outros.most_common():
            print(f"  {n:4d}  {nome}")
    if len(exemplos) < MIN_FOTOS:
        print(f"Poucas fotos ({len(exemplos)} < {MIN_FOTOS}): mantendo zero-shot.")
        return W0, None

    X = embeddings_imagens(modelo, preprocess, [c for c, _ in exemplos])
    y = torch.tensor([k for _, k in exemplos])
    for k, n in sorted(Counter(y.tolist()).items(), key=lambda t: -t[1]):
        print(f"  {n:4d} fotos  {ids[k]}")

    # Validação cruzada: só aplica o ajuste se acertar mais que o zero-shot
    zero = acuracia(W0, X, y)
    perm = torch.randperm(len(y), generator=torch.Generator().manual_seed(0))
    k = min(5, len(y))
    melhor = (zero, None)
    for lam in (1.0, 0.1, 0.01, 0.001):
        certos = 0
        for f in range(k):
            val = perm[f::k]
            tr = torch.cat([perm[j::k] for j in range(k) if j != f])
            certos += acuracia(treinar(W0, X[tr], y[tr], lam), X[val], y[val]) * len(val)
        cv = certos / len(y)
        print(f"  lam={lam:<6} acurácia (validação cruzada): {cv:.0%}")
        if cv > melhor[0] + 1e-6:   # empate não é ganho (arredondamento de float)
            melhor = (cv, lam)

    print(f"Zero-shot nas mesmas fotos: {zero:.0%}")
    if melhor[1] is None:
        print("O ajuste não melhorou: mantendo zero-shot.")
        return W0, None
    print(f"Aplicando ajuste (lam={melhor[1]}): {zero:.0%} -> {melhor[0]:.0%}")
    return treinar(W0, X, y, melhor[1]), f"ajustado {date.today():%Y-%m-%d} ({len(y)} fotos)"


def embeddings_textos(modelo, tokenizer, alvos):
    vetores = []
    with torch.no_grad():
        for a in alvos:
            t = modelo.encode_text(tokenizer(a["frases"]))
            m = (t / t.norm(dim=-1, keepdim=True)).mean(dim=0)
            vetores.append(m / m.norm())
    return torch.stack(vetores)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--aprender", action="store_true", help="Ajusta os vetores com as fotos confirmadas no app")
    ap.add_argument("--url", default="https://identificarpraga.vercel.app", help="URL do app publicado")
    ap.add_argument("--nova-especie", default="", help="Nome popular, igual ao digitado em 'Outra' no app")
    ap.add_argument("--cientifico", default="", help="Nome científico da nova espécie")
    ap.add_argument("--tipo", default="praga", choices=TIPOS, help="Tipo da nova espécie")
    args = ap.parse_args()
    chave = os.environ.get("FEEDBACK_ADMIN_KEY")
    if args.aprender and not chave:
        raise SystemExit("Defina FEEDBACK_ADMIN_KEY (a mesma configurada na Vercel).")

    arq_alvos, saida = os.path.join(CATALOGO, "alvos.json"), os.path.join(CATALOGO, "classes.json")
    with open(arq_alvos, encoding="utf-8") as f:
        alvos = json.load(f)
    novo = cadastrar(alvos, args.nova_especie, args.cientifico, args.tipo) if args.nova_especie.strip() else None
    ids = [a["id"] for a in alvos]
    if len(set(ids)) != len(ids):
        raise SystemExit("Ids repetidos em alvos.json.")

    print("Carregando BioCLIP...")
    modelo, _, preprocess = open_clip.create_model_and_transforms(NOME_MODELO)
    modelo.eval()
    embs = embeddings_textos(modelo, open_clip.get_tokenizer(NOME_MODELO), alvos)

    versao = f"cana zero-shot {date.today():%Y-%m-%d}"
    if args.aprender:
        embs, ajustada = aprender(modelo, preprocess, embs, ids, indice_nomes(alvos), args.url, chave, novo and novo["id"])
        if ajustada:
            versao = f"cana {ajustada}"
        elif novo:
            # Sem ganho no ajuste: a espécie nova entra pelo texto e as demais mantêm os vetores publicados
            with open(saida, encoding="utf-8") as f:
                atual = json.load(f)
            publicados = {c["id"]: c["emb"] for c in atual["classes"]}
            embs = torch.stack([torch.tensor(publicados[i]) if i in publicados else embs[k] for k, i in enumerate(ids)])
            versao = f"{atual['versao'].split(' + ')[0]} + {novo['id']} {date.today():%Y-%m-%d}"
        else:
            print("classes.json não foi alterado.")
            return

    dados = {
        "modelo": "imageomics/bioclip",
        "versao": versao,
        "tamanho": 224,
        "media": [0.48145466, 0.4578275, 0.40821073],
        "desvio": [0.26862954, 0.26130258, 0.27577711],
        "escala": ESCALA,
        "confianca_minima": CONFIANCA_MINIMA,
        "classes": [{
            "id": a["id"], "nome": a["nome"], "cientifico": a["cientifico"], "tipo": a["tipo"],
            "emb": [round(float(v), 6) for v in embs[i]],
        } for i, a in enumerate(alvos)],
    }
    if novo:
        gravar_novo_alvo(arq_alvos, novo)
    with open(saida, "w", encoding="utf-8", newline="\n") as f:
        json.dump(dados, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Pronto: {len(alvos)} alvos em {os.path.normpath(saida)}")


if __name__ == "__main__":
    main()
