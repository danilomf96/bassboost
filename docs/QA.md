# QA — BassBoost edição profissional, 21/10/2026

## Atualização: bandeja do sistema

Minimizar agora oculta a janela e mantém o programa na bandeja. Clique no ícone ou **Abrir BassBoost** restaura a janela; **Sair** encerra com o fluxo de salvamento existente. O X continua encerrando. `node tests/tray-check.cjs` passou em Electron com áudio simulado: dois ciclos de minimizar/reabrir, controlador disponível enquanto oculto e config preservado no encerramento. Essa atualização modifica `main.js`, acrescenta `tests/tray-check.cjs` e atualiza a documentação; o pacote foi reconstruído para incluir a bandeja.

**65/65 testes Node aprovados** (30 legados + 32 de lógica profissional + 3 de empacotamento), **18/18 verificações de interface aprovadas**, build offline e integridade do pacote aprovados. O pacote atual é `dist/win-unpacked/`; o `dist/BassBoost.exe` antigo foi preservado e **não representa esta edição**.

Ambiente: Windows 11 x64, build 26200; Node 24.18.0, npm 11.16.0, Electron 44.7.2, electron-builder 26.15.3 e Playwright 1.64.1. CPU Intel Core i5-8250U, 8 processadores lógicos, aproximadamente 8 GiB RAM. A equipe trabalhou em sequência nas fases 0 a 5.

Todos os testes de gravação, UAC e alteração de volume usaram fixtures dentro do projeto. A ponte real foi usada somente para leitura de volume e formato. **Nenhum teste desta edição escreveu no APO real, alterou o volume mestre ou executou plugin VST.** O atalho na Área de Trabalho foi criado e inspecionado, sem abrir o aplicativo de produção.

## Resultado das verificações

| Verificação | Resultado e alcance |
| --- | --- |
| Regressão legada | 30 testes preservados e aprovados: matemática, clipping possível, volume/boost, persistência, gravação atômica, concorrência, debounce, fechamento, permissões simuladas e arquivos com BOM/UTF-16. A fixture de integração já contém Include e backup, conforme o novo contrato de não modificar `config.txt`. |
| Compatibilidade neutra | `formatConfig` com controles novos neutros devolve exatamente os bytes da v1. `cleanSettings` inválido retorna `DEFAULTS`; `settings.json` conserva só quatro chaves. `pro.json` separado, versionado e limpo por validadores próprios. |
| EQ profissional | Dez bandas gráficas, até dez paramétricas, Sub/Punch, médios/agudos, HPF/LPF, preamp manual, compensação e omissão por Nyquist cobertos por testes. Ganhos da curva incluem os filtros novos e usam a taxa do dispositivo. |
| Canais e formato | Configs de layouts e máscaras, ausência de LFE/SL em estéreo, guardas, balanço, Copy positivo e fechamento `Channel: all` aprovados em testes. `format` lido ao abrir/trocar dispositivo, fora do polling. Leitura real: 2 canais, 48.000 Hz, máscara 3. Hardware multicanal permanece não verificado. |
| Ponte e limites | Script: 8.460 unidades UTF-16; `EncodedCommand`: 22.560 caracteres, abaixo do limite da linha de comando do Windows. `get` e `format` funcionaram no mesmo processo PowerShell, incluindo carregamento do script dentro do ASAR. |
| Rotação dos knobs | Matemática pura e gestos em Electron aprovados: +90°, limites/vão inferior, inversão, laterais, centro, Shift, detent, clique sem salto, captura e soltura fora. Grave 6→12; volume 44→111 ±1. Roda, teclado, reset, foco e atalhos preservados. |
| IR e WAV | Três presets principais × três taxas × dois canais: RT60 por Schroeder T20×3 dentro das tolerâncias pedidas nas quatro bandas. WAV float32, correlação, fade, FFT/pico, intensidade, neutralidade e config cobertos. Isso mede síntese numérica, não áudio do endpoint. |
| IR dentro do pacote | **Aprovado em Electron/ASAR:** worker gerou WAV de 28.896 frames a 48 kHz em fixture; o arquivo referenciado permaneceu após fechar; `config.txt` preservado. Ponte empacotada leu formato real, sem writes de áudio. |
| 432 Hz | Validador PE aprovado com DLLs fictícias x86, sem export e x64 válido. Controles independentes aparecem **Indisponíveis**, com motivo. Nenhum plugin presente/aprovado, nenhuma medição 432 Hz, nenhum `pitch432.txt` ativo. |
| BYPASS | Remove todos os filtros próprios, canais, ambiente e eventual Include de pitch; produz somente `Preamp: 0 dB`. Volume Windows continua disponível. Escuta real não realizada. |
| Integridade e segurança | 14 arquivos de runtime no ASAR, idênticos aos fontes, sem tests/harness; idade do ASAR conferida. Nove métodos públicos, IPC validado, renderer sem Node, isolamento/sandbox e CSP sem rede aprovados. |
| Interface | 820×560 e 680×480, abas, dez bandas, edição paramétrica, canal indisponível, ambiente, pitch indisponível, overlays ausente/permissão, foco e atalhos aprovados. Sem overflow ou erros JavaScript inesperados nas três sessões. |
| Ícone | ICO com sete PNGs 16/24/32/48/64/128/256 px, CRCs, descompressão e pixels verificados. Sete imagens confirmadas nos recursos do EXE, iguais ao ICO. `extraResources/icon.ico` também confere. Sem assinatura digital. |
| Abertura/atalho | BAT ASCII sem BOM, invocação direta sem `npm start`, instalação condicionada à falta do Electron. Teste COM de `.lnk` em pasta temporária com espaço/acento: alvo atual e fallback desatualizado aprovados. Atalho real criado/lido de volta e cache de ícones atualizado. |
| Build offline | `dist:dir` concluído com dependências locais, npm offline e proxy de rede indisponível. Sem download de pacote nem compilação node-gyp. Mantidos somente `pt-BR.pak` e `en-US.pak`. |

## Medidas antes e depois

| Medida | Antes — fase 0 | Depois — fase 5 | Resultado |
| --- | ---: | ---: | --- |
| Ponte até primeira resposta, mediana de 5 | 917,75 ms | 773,75 ms | Variação observada −15,69%; nenhum cache C# implementado |
| IPC `getStatus` por minuto parado | 197,53 | 0 | Push substituiu polling do renderer |
| Leituras `get` da ponte por minuto parado | 59,86 | 29,92 | Polling passou de 1 s a 2 s |
| `win-unpacked`, bytes | 384.998.037 | 335.618.590 | −49.379.447 bytes / −47,09 MiB / −12,83% |
| `win-unpacked`, MiB | 367,16 | 320,07 | Economia mantida após medir |
| EXE, bytes | 245.590.016 | 245.590.016 | Tamanho do Electron inalterado |
| Locales, bytes / arquivos | 50.643.501 / 55 | 1.283.583 / 2 | −49.359.918 bytes |

Partidas antes (ms): 3640,97; 800,52; 1927,40; 917,75; 911,61. Depois: 2573,60; 773,75; 716,82; 719,79; 965,23. Cada partida criou e fechou uma ponte real; o cronômetro inclui spawn, Add-Type, COM e primeira resposta JSON. Não se atribui a diferença de startup a uma otimização: nenhum cache foi adicionado e não houve ganho demonstrado de 20%. A ponte agora também oferece formato do dispositivo.

O intervalo idle foi de 60,143 s antes (198 IPC, 60 leituras) e 60,152 s depois (0 IPC, 30 leituras). Janela visível durante todos os checkpoints; renderer/preload/main reais com APO e ponte simulados. O teste não chamou `getStatus` durante o intervalo. Estado estável produziu zero eventos redundantes de status depois. As medições ocorreram sem build ou testes pesados concorrentes. Uma primeira amostra antiga com janela invisível no fim foi invalidada e preservada no histórico do baseline; a tabela usa somente a amostra válida.

Tamanho é a soma recursiva dos bytes de arquivos regulares, não espaço alocado no disco. Fontes foram hashados antes/depois da medição e permaneceram inalterados. Evidências: [baseline-pro.json](qa-artifacts/baseline-pro.json), [after-pro.json](qa-artifacts/after-pro.json).

## Limitações e portões pendentes

| Item | Estado e motivo |
| --- | --- |
| 432 Hz na saída | **Indisponível:** pasta VSTPlugins vazia, sem VST2 x64 válido e sem teste 432 ±1,5 Hz / controle 440 ±0,5 Hz. Nada foi baixado ou instalado. |
| 432 Hz no microfone | **Indisponível:** mesmos portões; nenhuma captura consentida. Mesmo com plugin aprovado, só poderia afirmar “aplicado, não verificado” até medir captura. Qualidade, eco e latência não avaliados. |
| Possível efeito sobre microfone | **Não verificado:** documentação do APO inclui capture no escopo padrão; isso sugere que Include sem escopo pode afetar entrada habilitada. Não houve Benchmark/captura nesta edição. Nenhum `Stage` ou `Device` foi adicionado automaticamente. |
| 5.1/7.1 e LFE | **Não verificados em hardware:** saída disponível é estéreo. UI bloqueia canais ausentes. “5.2” é tratado como 5.1, conforme pedido. |
| Mono/largura por Copy | **Não verificado no APO real:** fórmulas/configs e UI aprovados; falta Benchmark numérico provando L==R no modo mono. |
| Convolution dentro de If | **Não verificado:** falta Benchmark a 44,1/48 kHz. Implementação gera somente a IR da taxa atual, com regeneração na mudança de taxa e aviso na UI. |
| IR de 4 segundos | **CPU/latência não verificadas:** Catedral existe, mas não houve medição do APO real. |
| Benchmark que troca filtros reais | **Não executado:** confirmação solicitada de que o áudio está pausado ainda não recebida. O teste modifica o som real temporariamente; a autorização não foi presumida. |
| Caminho audível, YouTube Music, persistência sonora | **Não verificados nesta edição:** testes funcionais e numéricos não substituem escuta/captura do endpoint. A instalação anterior do APO exigiu reinício; não há confirmação de ativação após reboot. |
| UAC real e SetVolume real | **Não exercitados:** casos de permissão, cancelamento, concorrência e volume usam simulação. Leituras reais passaram. |
| Proteção contra clipping | **Sem garantia:** proteção não é limiter. Config legada máxima ainda permite pico aproximado de +20,9 dB. Filtros externos preservados também se somam ao resultado. |

O Benchmark e a integração real registrados anteriormente em `apo-benchmark.log` e `installed-apo-result.json` pertencem à v1. Eles **não validam** Copy, Convolution condicional, pitch ou escopo de captura desta edição. `portable-results.json` e `portatil-real.png` também são históricos da v1.

Extras omitidos: presets JSON/importação/exportação, slots A/B, delay, mudo/solo por canal e ambientes Estádio, Casa de show, Cinema, Banheiro e Voz/podcast. Catedral foi incluída, com a limitação de medição acima. Sem 7.1 virtual nem compressor/limitador.

## Pacote e atalho entregues

Pacote atual: `C:\Users\USUARIO\Desktop\Nova pasta\bassboost\dist\win-unpacked\BassBoost.exe`, acompanhado de toda a pasta `win-unpacked`. SHA-256 do EXE: `fdd27a38959d358c26e16829060d881dee6245bab1fbdb056474089c4ed1f0cb`. SHA-256 do ASAR: `1e30515705520e68f94d3e1b4e8627cc0707ba7a050a19b18f83c73cb86976a7`.

Atalho real confirmado: `C:\Users\USUARIO\Desktop\BassBoost.lnk`.

- TargetPath: `C:\Users\USUARIO\Desktop\Nova pasta\bassboost\dist\win-unpacked\BassBoost.exe`.
- Arguments: vazio; WorkingDirectory: raiz do projeto.
- IconLocation: `C:\Users\USUARIO\Desktop\Nova pasta\bassboost\build\icon.ico,0`.
- Description: `BassBoost - painel profissional de audio do Windows`.
- Marcador `.cache/atalho.txt` escrito; `ie4uinit.exe -show` executado.

O script checa a idade do ASAR contra todos os fontes de runtime e o ícone antes de escolher o EXE; fallback usa Electron com argumento da raiz. Recrie o atalho se mover a pasta ou rodar `npm run dist`. O BAT pode piscar o console; o `.lnk` abre sem console. Evidências: [package-results.json](qa-artifacts/package-results.json), [atalho-pro.json](qa-artifacts/atalho-pro.json), [asar-runtime-results.json](qa-artifacts/asar-runtime-results.json).

## Arquivos e comandos

Runtime alterado: `audio-math.js`, `system-audio.js`, `volume-bridge.ps1`, `preload.js`, `main.js`, `app.js`, `index.html`, `styles.css`. Runtime novo: `pro-state.js`, `ir-dsp.js`, `ir-worker.js`, `ir-store.js`, `vst-validator.js`.

Empacotamento/documentação: `package.json`, `.npmrc`, `scripts/build.cjs`, `scripts/gerar-icone.cjs`, `build/icon.ico`, `iniciar.bat`, `criar-atalho.ps1`, `README.md`, `QA.md`. Dependências existentes foram reutilizadas, sem plugin/framework novo. Cache npm agora fica dentro do projeto; o cache externo antigo foi preservado.

Testes/harnesses: `tests/audio-math.test.js`, `tests/system-audio.test.js`, `tests/pro-audio.test.js`, `tests/pro-controller.test.js`, `tests/ir.test.js`, `tests/vst-validator.test.js`, `tests/packaging.test.js`, `tests/electron-harness.cjs`, `tests/ui-check.cjs`, `tests/package-check.cjs`, `tests/baseline-harness.cjs`, `tests/measure-baseline.cjs`, `tests/asar-check.cjs`, `tests/asar-runtime-check.cjs`. Artefatos estruturados, logs e screenshots estão em `qa-artifacts/`.

Comandos executados com sucesso nas fases de QA (npm invocado como `npm.cmd` devido à política de scripts do PowerShell):

```powershell
npm.cmd --offline --no-update-notifier test
npm.cmd run icone
npm.cmd --offline --no-update-notifier run dist:dir
npm.cmd --offline --no-update-notifier run test:ui
node tests/package-check.cjs
npm.cmd --offline --no-update-notifier run atalho
node tests/measure-baseline.cjs after-pro.json
node tests/asar-check.cjs
```

Logs: [testes](qa-artifacts/after-pro-tests.log), [UI](qa-artifacts/ui-pro.log), [build](qa-artifacts/build-pro.log), [ASAR](qa-artifacts/asar-runtime.log). Resultado dos 18 checks: [ui-results.json](qa-artifacts/ui-results.json). Screenshots atuais incluem [painel](qa-artifacts/painel-820x560.png), [janela mínima](qa-artifacts/painel-680x480.png), [EQ](qa-artifacts/eq-820x560.png), [paramétrico](qa-artifacts/parametrico-820x560.png), [canais](qa-artifacts/canais-820x560.png), [ambiente](qa-artifacts/ambiente-820x560.png) e [432 indisponível](qa-artifacts/432-indisponivel-820x560.png).
