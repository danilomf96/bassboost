# Fase 2 — Deck + Mixer (desenho para validar)

## Ponto de partida (já existe no `app.js`)

- Dois `<audio>` (`decks`) mais o `LoopEngine` (outro `AudioContext`, só para músicas com loop) e o cruzamento em potência igual (`playIndex`, `settle`, `mix.gains`).
- O volume do palco é o `.volume` de cada elemento. A saída vai por `setSinkId` direto no `<audio>` e no contexto do `LoopEngine`.
- O espectro escuta uma cópia (`captureStream`) e a pré-escuta é um terceiro `<audio>` separado, solto da saída do palco.
- O LUFS de cada música já é calculado na análise (`track.analysis.lufs`), mas ainda não é usado.

Ou seja: a fase 2 não parte do zero. Ela tira isso de dentro de uma closure de 1.200 linhas, junta tudo num grafo só e acrescenta o que falta (EQ, fader manual, ganho por LUFS, PFL).

## Grafo de áudio (um `AudioContext` mestre, `sinkId` = saída do palco)

```
<audio> A ─ MediaElementSource ─ trim(LUFS) ─ EQ 3 bandas ─ fader A ─┬──────────────┐
<audio> B ─ MediaElementSource ─ trim(LUFS) ─ EQ 3 bandas ─ fader B ─┤              │
LoopEngine (usa o mesmo contexto) ─ trim ─ EQ ─ fader L ─────────────┘              │
                                                                                    ▼
                                   volume do player (master) ─ limitador de segurança ─ analisador (espectro) ─ destination
cada faixa ─ envio PFL (0/1) ─ barramento de pré-escuta ─ MediaStreamDestination ─ <audio> oculto ─ setSinkId(fone)
```

- Crossfader e "Troca suave" passam a ser o mesmo mecanismo: mexem nos faders A/B (curva de `src/shared/mix-math.js`).
- EQ por deck: grave (~100 Hz), médio (~1 kHz) e agudo (~8 kHz), com "kill". É separado do Equalizer APO, que continua sendo o EQ do sistema.
- Ganho automático: `trim = alvo − LUFS da música`, limitado a ±6 dB, ligável/desligável. O alvo é um valor único.
- O espectro lê o analisador do grafo e deixa de usar `captureStream`.
- A pré-escuta de música da lista (botão do fone) continua como hoje. O PFL novo serve para ouvir um deck que já está carregado.

## Divisão do `app.js`

| Módulo | Conteúdo | Origem |
|---|---|---|
| `src/shared/mix-math.js` | curvas de cruzamento, trim por LUFS, mapeamento do EQ (puro, com testes unitários) | novo |
| `js/mixer.js` | `Mixer`: contexto, faixas, mestre, limitador, analisador, barramento de pré-escuta, saídas | novo |
| `js/deck.js` | `Deck`: `<audio>` ou loop, load/play/seek, trim/EQ/fader/PFL | `decks`, `stopElement`, `switchTo` |
| `js/player.js` | transporte, Troca suave, avanço automático | `playIndex`, `settle`, `togglePlay`… |
| `js/playlist.js` | lista, análise em segundo plano, tooltip | `renderPlayer`, `analyzeNext` |
| `js/spectrum.js` | só o desenho | `connectSpectrum`, `drawSpectrum` |
| `js/outputs.js` | seletores de saída e pré-escuta | `applySink`, `cueTrack` |
| `js/loop-editor.js` | editor de loop | `renderLoop`, `saveLoop`… |
| `app.js` | Pro, APO, knobs, curva, configuração | o que sobra (~600 linhas) |

## Entrega em quatro commits (cada um com `ui-check` verde)

1. **2a — extração sem mudar comportamento:** `spectrum`, `outputs`, `loop-editor`, `playlist`. Os testes não mudam.
2. **2b — grafo único:** `Mixer` e `Deck` por baixo do player atual, EQ plano, faders = cruzamento atual, espectro no analisador. O som e a interface ficam iguais.
3. **2c — aba Mixer:** dois decks (título, tempo, BPM/tom, EQ, trim, PFL), crossfader, "carregar no deck A/B" na lista.
4. **2d — LUFS automático e PFL** nos decks ao vivo, mais testes e capturas de tela.

## Riscos

- **A saída do palco passa a depender do Web Audio.** Hoje cada `<audio>` toca por conta própria. Mitigação: vigia do estado do contexto (`suspended` → `resume()`, `closed` → alerta `setAlert`) e teste de queda do contexto.
- **Latência da pré-escuta:** `MediaStreamDestination` → `<audio>` soma ~50–100 ms. É aceitável para ouvir, mas não serve para casar batida (isso é a fase 4).
- **Memória:** o `LoopEngine` decodifica a música inteira (máquina de 8 GB). Mantém-se **um único loop por vez**, como hoje; uma música com loop só ocupa um deck por vez.
- **Teste:** o `ui-check` continua instável com pouca RAM. Os testes novos de matemática ficam no `node --test`, que não depende disso.

## Decisões que preciso que você valide

1. Trocar a saída direta do `<audio>` por um grafo Web Audio único (com a vigia acima) está bom?
2. O EQ por deck é de 3 bandas com kill, de −24 a +6 dB. Serve?
3. A aba Mixer aparece nos perfis **Eventos** e **Pro**. O **Player** continua simples, só com o player e o mini. Serve?
4. Fazer o 2a e o 2b (refatoração, sem mudança visível) antes da aba Mixer. Serve?

## Registro da 2b (feita)

- `js/mixer.js`: um `AudioContext` mestre (`latencyHint: 'playback'`), um fader por fonte, o barramento, o volume do player e o analisador. O `LoopEngine` deixou de ter contexto, ganho e analisador próprios e toca no fader dele.
- A saída do palco passou a ser `mixer.setSinkId` (antes, um `setSinkId` em cada `<audio>` e no `LoopEngine`). A pré-escuta continua fora do grafo.
- O analisador lê o barramento, **antes** do volume do player, porque o `ui-check` exige que o espectro acenda com o volume em 0. O espectro deixou de usar `captureStream`.
- Os níveis usam `.value` (efeito imediato, como o `volume` do `<audio>`), sem rampa: uma rampa deixaria vazar um sopro no começo da música com o volume em 0.
- Vigia: se o contexto parar depois de ter tocado, tenta `resume()` e só mostra o alerta se não voltar em 1,5 s. Cada play chama `mixer.resume()` antes.
- **Adiado para a 2c:** o limitador de segurança e a classe `Deck`. Sem EQ nem ganho extra, nada passa de 0 dBFS no grafo, e o limitador alteraria o som do palco numa etapa que deve soar igual. O `Deck` só ganha função com os controles por deck.
- Teste: o cenário do cruzamento amostrava por tempo fixo e corria contra o "Avançar sozinho" (a música B chega ao ponto de avanço em ~5 s). Agora amostra até o cruzamento terminar.

## Registro da 2c (feita)

- **Áudio** (`47c2d09`): `mix-math.js` (EQ de −24 a +6 dB com kill, crossfader de topo plano), uma faixa por fonte no `Mixer` (EQ → crossfader → fader) e o limitador no mestre (−1 dBFS, razão 20:1).
- **Interface:** aba **Mixer** (perfis Eventos e Pro), botões **A/B** na lista, `js/mixer-panel.js` para o desenho e `player.js` para as ações (`loadToDeck`, `playDeck`, `ejectDeck`, `activateDeck`). A música de cada deck vem do `src` do `<audio>`, sem estado novo.
- **Crossfader de topo plano**, não potência igual: no centro os dois decks valem 100%, então um deck sozinho soa igual ao de antes e o centro é o ponto neutro. Com duas músicas juntas, o centro soma mais (cerca de +3 dB); o volume geral compensa.
- **Regras de convivência com o automático:** com um deck tocando à mão, clicar numa música da lista e o "Avançar sozinho" não sobrescrevem o outro deck; o player passa a mostrar o deck que continua no ar quando o ativo pausa ou acaba.
- **Limite conhecido:** o loop (`LoopEngine`) não passa pelo crossfader e o EQ dos decks não age nele. Não é possível tocar um deck com o loop tocando (o programa avisa).
- **Layout:** a curva do APO some enquanto a aba Mixer está aberta (`data-tab` no `appShell`), para os decks caberem em 820 × 560.
- **Adiado para a 2d:** ganho automático por LUFS (trim por deck) e PFL (pré-escuta de um deck ao vivo). A classe `Deck` continua desnecessária: o estado de cada deck cabe no `<audio>` e na faixa do `Mixer`.

## Registro da 2d-1 (feita): ganho automático por LUFS

- `mix-math.trimDb(lufs, alvo, limite)`: `alvo − LUFS`, limitado a ±6 dB e arredondado a 0,1 dB; sem LUFS medido o ganho é 0. Alvos oferecidos: −16, −14 (padrão), −12 e −10 LUFS.
- Cada faixa do `Mixer` ganhou um estágio `trim` antes do EQ. O ganho é aplicado quando a música é posta no deck e só em decks parados (`applyTrims({ onlyIdle: true })`); ligar, desligar ou trocar o alvo usa uma rampa curta e vale também para decks tocando, porque é uma ação do operador.
- **Desligado por padrão**, para o som continuar sendo o do arquivo. A escolha e o alvo ficam em `localStorage` (`bassboost.mixer.autogain`, `.alvo`).
- O ganho de cada deck aparece no cabeçalho do deck (`deck-trim`) e no snapshot do `laquilaMix`.

## Registro da 2d-2 (feita): PFL

- Cada faixa do `Mixer` tem um envio (`pfl`, 0 ou 1) tirado depois do EQ e antes do crossfader e do fader, para o `cueBus`. O `cueBus` sai por um `MediaStreamAudioDestinationNode` num `<audio>` oculto, criado na primeira vez que o PFL liga (gesto do operador) e com a saída escolhida no seletor do fone (`mixer.pflSink`).
- **Segurança do palco:** o botão exige uma saída de fone escolhida; se ela sumir ou voltar ao padrão do Windows, `applySink` desliga todos os PFL e avisa. Sem isso o PFL tocaria na saída padrão, que costuma ser a do palco.
- Teste: o barramento do fone ganha um analisador próprio, então o roteamento é verificado sem dispositivo de fone: sem PFL nada chega ao fone, ligado chega, e continua chegando com o crossfader cortando o deck no palco.
- Limite conhecido: o caminho via `MediaStream` soma 50 a 100 ms de atraso; serve para ouvir, não para casar batida (a fase 4 trata da sincronia).

## Fase 2 concluída

Mixer com grafo único, EQ por deck, crossfader, limitador, ganho automático por LUFS e PFL. Pendente fora do código: ouvir numa saída P2 real e o cenário 1 do `ui-check`.
