# Fases 3 e 4 — vídeo, Estúdio Lite, forma de onda e sincronia

## Decisões

**Vídeo no grafo de áudio.** Os dois decks passaram de `<audio>` para `<video>`: tocam áudio como antes e carregam a imagem. O som de um vídeo
entra no `Mixer` como qualquer música, então EQ, crossfader, ganho automático, PFL e os fades da tela valem sem código novo.

**A janela Program não decodifica por conta própria o que toca.** Ela é um segundo `BrowserWindow`, mudo, que recebe quadros de estado
(`shared/studio.js`): para cada deck, qual vídeo, em que ponto, em que velocidade, com que opacidade, mais a cobertura (ao vivo, preto,
espera) e o atraso do som. O processo principal valida cada quadro (`cleanFrame`) antes de repassar. A janela mantém a imagem no tempo do deck
(`planLayer`): desvio acima de 0,3 s salta; abaixo disso a velocidade é ajustada em até 5%, sem salto visível. Quadros saem a cada evento do
deck, a cada passo de um fade e a cada 250 ms.

**Atraso do som.** A placa de som toca depois do que o contexto de áudio processa (`outputLatency + baseLatency`); a imagem espera esse
tempo e o operador soma um ajuste manual (−200 a +500 ms).

**Preview e Program são os dois decks.** O Preview é o deck que não está no ar. O TAKE reaproveita a rampa da Troca suave (`startRamp`),
com a mesma curva de potência igual no som e a opacidade do vídeo que entra subindo junto. O corte espera o novo vídeo tocar de verdade
(o antigo segue no ar nesse intervalo) e troca de uma vez. Os monitores ficam fixos nos decks A e B (só a etiqueta muda de lado): mover um
elemento de vídeo no DOM pode pausá-lo.

**Memória.** A análise e o loop decodificam o arquivo inteiro. A biblioteca informa o tamanho e `analyzable` (200 MB de áudio, 80 MB de
vídeo); acima disso o arquivo toca, sem análise. O loop é recusado para vídeo na biblioteca e na interface.

**Codec.** O Electron decodifica H.264/AAC e WebM (VP8/VP9), não H.265. Quando o decodificador recusa um vídeo, o aviso explica isso. `.mov`
é servido como MP4 e só toca se tiver H.264.

**Forma de onda.** 400 pontos de pico (na raiz quadrada), um caractere cada (64 níveis), dentro da análise. A versão da análise subiu para 2:
as antigas são descartadas e refeitas em segundo plano.

**Sincronia (`shared/sync.js`).** Tempo: o seguidor muda a velocidade de reprodução (±8%, tom travado) para ter o BPM do outro, tentando 1x,
2x e 0,5x. Fase: desloca o seguidor menos de meia batida dele para as próximas batidas coincidirem. Saltar numa música leva um tempo; o
atraso do primeiro salto é medido e descontado nos seguintes (até quatro tentativas, tolerância de 15 ms). O botão só liga com BPM, início da
batida e confiança de pelo menos 0,25 nos dois decks.

## Descoberta durante os testes: o detector de BPM inventava ritmo

Um tom puro de 440 Hz recebia BPM 60,6 com confiança 1,0, e ruído branco, BPM 126 com confiança 0,66. A confiança era
`pontuação / (média × 4)`: num tom o único ataque é o início do arquivo, a média é minúscula e a razão estoura. Medindo, música com batida
fica com a melhor pontuação de 48 a 73 vezes a mediana dos candidatos; ruído, de 6 a 13; tom, 2. Agora `detect` devolve `null` com menos de
8 ataques ou proeminência abaixo de 8, e a confiança é reduzida de forma proporcional entre 8 e 24. Música com batida clara não muda (1,00).

## Pendente

- **Ouvir e ver em equipamento real:** tela cheia num projetor, a latência real da placa de som e o atraso da imagem. Nenhum teste automático
  mede isso.
- Vídeo longo (acima de 80 MB) toca sem análise; um arquivo muito grande tocando em dois decks pesa na memória de uma máquina de 8 GB.
- O loop (`LoopEngine`) não tem tempo nem SYNC.
- Beatgrid editável (ajuste manual de início e BPM por deck) fica para depois; hoje vale a medida da análise.
