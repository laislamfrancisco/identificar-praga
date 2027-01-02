# Arquitetura

```
                       vercel.json (gateway: rotas e cabeçalhos)
        ┌─────────────────────────┼──────────────────────────┐
        ▼                         ▼                          ▼
  /  → web (estático)    /api/catalogo → catalogo    /api/feedback → feedback ──► Vercel Blob (privado)
  BioCLIP no navegador            ▲                                                   │
                                  │ classes.json (pull request)                       │
                                  └────────────── aprendizado (GitHub Actions) ◄──────┘
```

Cada serviço tem suas dependências e só conversa com os outros por HTTP ou, no caso do aprendizado, por um arquivo versionado. Os três serviços publicados sobem e voltam juntos no mesmo deploy (Vercel Services, em beta).

## Identificação (`services/web/pragas.js`)

1. A foto é cortada em um quadrado central, reduzida para 224 × 224 e normalizada como no open_clip (RGB, CHW). Qualquer diferença aqui reduz a precisão sem dar erro.
2. O codificador visual do BioCLIP (`bioclip_visual.onnx`, int8, 87.776.846 bytes) devolve um vetor de 512 posições **já normalizado**. Ao exportar o modelo de novo, mantenha isso.
3. `logit = escala × (foto · alvo)`, seguido de softmax. São mostrados os 3 alvos mais prováveis.
4. Abaixo de `confianca_minima`, o app mostra "Não identificado com segurança".

O modelo só escolhe entre os 33 alvos de `alvos.json`: 16 pragas, 11 doenças, 4 inimigos naturais e 2 controles ("Cana sadia" e "Sem praga ou cana na foto").

## Precisão medida

Teste de 30/12/2026 com 215 fotos do iNaturalist, de 20 dos 33 alvos (até 12 por alvo), usando o mesmo `.onnx`:

| Configuração | 1º lugar certo | Entre os 3 primeiros |
|---|---|---|
| Só frases descritivas | 64% | 87% |
| Taxonomia + frases (em uso) | 73% | 89% |

| Confiança | Fotos com diagnóstico | Diagnósticos certos |
|---|---|---|
| Escala 100, mínimo 40% (antes) | 96% | 76% |
| Escala 40, mínimo 50% (em uso) | 67% | 88% |

Limites desse teste:

- As frases e a escala foram escolhidas com essas mesmas fotos, então o resultado em campo tende a ser menor.
- **As doenças quase não foram testadas:** havia só 2 fotos de ferrugem-marrom (2 acertos) e 9 de podridão-vermelha (nenhum acerto). As outras 9 doenças não têm medição.
- Também sem fotos: migdolus, lagarta-elasmo, percevejo-castanho e o controle "Sem praga ou cana na foto".
- Confusões frequentes: as duas cigarrinhas entre si, pulgão-da-cana com pulgão-amarelo e cochonilha-rosada com outros alvos.

Fotos de campo confirmadas pelo app são a melhor forma de melhorar esses pontos.

## Feedback (`services/feedback`)

- `POST /api/feedback` (multipart: `dados` + `foto`) aceita só a mesma origem, JPEG de até 3 MB e ids de alvo válidos. Grava apenas `predito`, `correto`, `confianca`, `acertou`, `outro`, `top3`, `versao`, `data` e `foto`.
- `GET /api/feedback` lista os registros e `?arquivo=` baixa um deles. O envio é aberto, sem login; a leitura e o download exigem `Authorization: Bearer <FEEDBACK_ADMIN_KEY>`.
- A foto é regravada no navegador antes do envio, sem EXIF nem GPS. Não são gravados IP nem user-agent.
- Os arquivos ficam em `feedback-cana/`. As confirmações da antiga versão doméstica, em `feedback/`, continuam no Blob, mas não são usadas.
- Não há limite de envios por usuário. Se houver abuso, crie uma regra no Vercel Firewall.

## Aprendizado (`services/aprendizado/aprender.py`)

Ajusta os vetores dos alvos com as fotos confirmadas, mantendo-os próximos dos vetores de texto. O novo `classes.json` só é gravado se a validação cruzada (5 partes) superar a versão só com texto. As respostas "Outra" são sugestões de novos alvos e só aparecem ao rodar no computador, porque o log do GitHub Actions é público. Elas passam a valer como exemplos quando o nome digitado corresponde ao nome, nome científico ou id de um alvo cadastrado. Com `--nova-especie`, o alvo é cadastrado na mesma execução e entra no catálogo mesmo que o ajuste não supere a versão só com texto.

As respostas são anônimas e podem estar erradas: revise o pull request antes de aprovar.

## Offline (`services/web/sw.js`)

| Recurso | Estratégia |
|---|---|
| Páginas, scripts e catálogo | rede primeiro, cache como reserva |
| Modelo `.onnx` e onnxruntime-web | cache primeiro |
| `/api/feedback` | nunca passa pelo cache |

O primeiro download do modelo pede confirmação. Enviar uma confirmação exige internet.
