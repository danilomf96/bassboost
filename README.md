# Laquila Eventos (antigo BassBoost)

O aplicativo foi renomeado para **Laquila Eventos**: título da janela, cabeçalho, bandeja e mensagens. Arquivos, `BassBoost.exe`, atalho `.lnk`, pasta de preferências e identificador interno continuam com o nome antigo, para não perder ajustes nem atalhos fixados.

## Edição profissional

Painel offline para Windows 11 x64, Electron 44 e Equalizer APO. Controla o volume da saída do palco, gera filtros para o áudio do sistema e tem um player para eventos.

**Abra o atalho `BassBoost` na Área de Trabalho ou `dist\win-unpacked\BassBoost.exe`.** Mantenha a pasta `win-unpacked` inteira. Esse pacote inclui o Electron e não exige Node.js.

Ao minimizar, o BassBoost fica na bandeja do sistema, perto do relógio (o Windows pode colocá-lo no menu da seta). Clique no ícone para reabrir; o botão direito oferece **Abrir BassBoost** e **Sair**. O botão X encerra o programa; com música tocando no palco, ele e o **Sair** perguntam antes (veja Blindagem).

O arquivo `dist\BassBoost.exe` que já existia é o portátil antigo da v1 e **não contém esta edição**. Ele foi preservado. `npm run dist` pode gerar outro portátil, mas essa compactação é opcional e não foi repetida nesta entrega.

## Preparar o Equalizer APO

1. Instale o [Equalizer APO oficial](https://sourceforge.net/projects/equalizerapo/).
2. No **Device Selector** (ou **Configurator** em versões anteriores), habilite a saída de reprodução usada e reinicie o Windows quando solicitado.
3. Esta edição reutiliza o `Include: bassboost.txt` já existente no `config.txt`. O aplicativo apenas verifica essa integração; **não reescreve o config do usuário nem comenta a demonstração do APO**. Se a linha estiver ausente, faça backup e acrescente-a manualmente antes de clicar em **Verificar novamente**.
4. Se houver falta de acesso aos arquivos próprios do BassBoost, o overlay oferece **Conceder permissão**. O UAC concede modificação na pasta de configuração ao usuário atual. Não é necessário abrir o aplicativo como administrador em toda execução.

O status ativo confirma a gravação dos filtros, não uma medição do som. O APO precisa estar habilitado na saída; ASIO, áudio exclusivo/raw e determinados drivers podem ignorar seus efeitos. Filtros existentes antes do Include continuam participando do resultado. Diretivas `Device`, `Channel`, `Stage` e `If` herdadas também podem restringir a aplicação.

**Microfone:** a documentação do APO inclui `capture` no escopo padrão. Portanto, sem escopo de dispositivo/estágio, o Include pode afetar um microfone que também tenha o APO habilitado. Isso é um risco identificado pela documentação, ainda não verificado por captura ou Benchmark nesta edição. Nenhuma alteração automática de `Stage` ou `Device` foi feita.

## Perfis

O seletor **Perfil**, à esquerda do cabeçalho, decide o que o programa usa. A escolha fica em `profile.json`, na pasta de preferências.

- **Player:** não usa o Equalizer APO. O programa nem o procura nem grava filtros. Ficam o volume do Windows, os fades, o Apresentador, o player e a Saúde do PC. Somem as abas Equalização, Canais, Ambientes e 432 Hz, o knob GRAVE, o BYPASS, a Proteção e a curva de resposta, e a janela de configuração nunca abre. Ao entrar no Player, o programa grava uma vez o arquivo do APO com os filtros desligados (`Preamp: 0 dB`), para o som não ficar com um grave que o perfil já não consegue mudar. Os ajustes salvos não são apagados. Se essa gravação falhar, o aviso aparece e o perfil vale mesmo assim.
- **Eventos:** usa o APO quando ele está pronto, e então mostra tudo. Sem o APO, esconde o que depende dele e **não abre a configuração sozinho**: o botão **Configurar Equalizer APO** fica no cabeçalho.
- **Pro (padrão):** tudo, como antes. Sem o APO pronto, a configuração abre ao iniciar.

Sair do Player verifica o APO de novo e reaplica os ajustes salvos. Trocar para o Pro sem o APO pronto abre a configuração. Se a aba aberta deixar de existir no novo perfil, o programa volta ao Painel.

## Modo mini

O botão **Mini** do player (ou a tecla **M**) reduz a janela para 560 × 210 px, sempre no topo, só com título, anterior/tocar/próxima, barra de progresso, volume do player e os botões FADE IN, FADE OUT e APRESENTADOR, com as durações já escolhidas. **Expandir** (ou **M**) volta ao tamanho e à aba de antes, também se a janela estava maximizada. Se o programa for fechado em mini, abre em mini.

## Mixer (dois decks)

Nos perfis **Eventos** e **Pro** (não no Player) a aba **Mixer** tem dois decks. Cada linha da lista do Player ganha os botões **A** e **B**, que carregam a música no deck, parada no primeiro som. No Mixer cada deck mostra título, tom, BPM e tempo, toca ou pausa por conta própria, tem barra de posição, **Ejetar** e um EQ de três bandas (grave 100 Hz, médio 1 kHz, agudo 8 kHz, de −24 a +6 dB) com **KILL**, que corta a banda por inteiro sem perder o valor escolhido. O **crossfader** passa de um deck ao outro; no centro os dois ficam inteiros, como numa mesa de DJ (duplo clique ou **Centro** volta ao meio). Tudo nasce neutro: com o EQ em 0 dB e o crossfader no centro o som é o do arquivo.

O player mostra o deck que entrou por último e passa para o outro quando ele pausa ou acaba. Com um deck tocando à mão, clicar numa música da lista não sobrescreve o outro: o programa avisa. O crossfader e o EQ valem para os decks A e B, não para a música com loop. Uma saída com ganho (EQ positivo ou duas músicas somadas) passa por um limitador de segurança em −1 dBFS. A curva do Equalizer APO fica escondida enquanto a aba Mixer está aberta.

**Ganho automático:** ligado na própria aba (desligado por padrão), leva cada música ao mesmo volume usando o LUFS medido na análise, com alvo de −16, −14, −12 ou −10 LUFS e no máximo 6 dB para cima ou para baixo; música ainda sem análise fica como está. O ganho vale quando a música entra no deck (por A/B, por clique na lista ou pela Troca suave): uma análise que termina com a música já no ar só vale na próxima vez, para o volume não saltar no meio. O ganho aplicado aparece em verde ao lado do tom e do BPM do deck.

**PFL:** o botão PFL de cada deck manda o deck só para a saída do **Fone** (a escolhida na aba Player), tirado depois do EQ e antes do crossfader e do fader: dá para ouvir o deck seguinte no fone com o crossfader ainda no outro lado. Sem saída de fone escolhida o botão recusa; se a saída do fone sumir ou voltar ao padrão do Windows, o PFL desliga sozinho, para não tocar no palco. A pré-escuta passa por um segundo caminho de áudio e soma de 50 a 100 ms de atraso: serve para ouvir, não para casar batida em tempo real.

## Vídeo e Estúdio (Preview, Program e Take)

A playlist aceita vídeo (**MP4, M4V, WebM e MOV**) além de música. O áudio do vídeo passa pelo mesmo Mixer (EQ, crossfader, ganho automático, PFL e fades). O programa toca **H.264 (MP4) e WebM**; vídeo em **H.265/HEVC**, que muitos celulares gravam, não toca e o aviso diz isso: converta antes. Arquivos acima de 200 MB (áudio) ou 80 MB (vídeo) tocam, mas não são analisados (sem BPM, tom nem ganho automático), porque a análise decodifica o arquivo inteiro na memória. O loop vale só para música.

A aba **Estúdio** (perfis Eventos e Pro) mostra os dois decks como dois monitores: **PROGRAM** (o que está no ar, com a borda vermelha) e **PREVIEW** (o que espera pronto). Carregue o que vem a seguir no Preview pelo botão **Preview** da lista da própria aba (carregar não muda o que está no ar) e dê o **TAKE**: por **Corte** ou por **Fade** de 1 a 3 s, com o som e a imagem trocando juntos. O que estava no ar sai e o deck vira o novo Preview. Vídeo começa no primeiro quadro.

A **janela Program** é a saída de vídeo para o projetor: só imagem, sem som (o som sai pelo Mixer, na saída do palco). **Abrir Program** usa a tela escolhida em "Tela do Program" (tela cheia) ou uma janela comum, para ensaiar com uma tela só; o **Esc** fecha. As **cenas** mudam a cobertura com fade: **AO VIVO** (a imagem do que está no ar), **PRETO** e **ESPERA** (uma imagem PNG, JPG ou WebP que você escolhe; fica lembrada). A imagem espera pelo atraso da placa de som e o **Atraso da imagem** (−200 a +500 ms, duplo clique zera) ajusta o que sobrar: se a boca não bate com a voz, mexa nele.

## Forma de onda e sincronia

Cada deck mostra a **forma de onda** da música (medida na análise, que roda sozinha em segundo plano; músicas analisadas antes desta versão são refeitas), com as batidas medidas e o ponto atual. Ela é a barra de posição: clique ou arraste para saltar, ou use as setas (5 s), **Home** e **End**.

O **Tempo** de cada deck vai de −8% a +8% **sem mudar o tom**; duplo clique volta a 0 e uma música nova sempre começa em 0. O BPM mostrado no deck já vale o tempo escolhido. O botão **SYNC** de um deck iguala o andamento ao do outro (aceita músicas medidas em tempo dobrado ou pela metade) e, com os dois tocando, desloca a música para as batidas caírem juntas; com um deck parado ele só iguala o andamento e avisa. SYNC só liga quando a análise mediu o BPM e a batida dos dois decks com confiança, e o botão diz por que não liga. Uma música sem ritmo (tom puro, ruído) não ganha BPM nenhum: a medição devolve "sem BPM" em vez de um número inventado.

## Knobs e atalhos

- **Arraste em círculo:** o ponteiro acompanha o ângulo relativo ao ponto segurado. Clicar não salta o valor. O arrasto vertical deixou de ser o padrão; à direita do centro, subir reduz o valor; à esquerda, subir aumenta.
- Segure **Shift** para um quarto da sensibilidade e para desativar o encaixe do volume em 100%. Sem Shift, a faixa 98–102% encaixa em 100%.
- Roda do mouse, setas e `Home`/`End` continuam disponíveis. Duplo clique restaura grave +6 dB ou o volume lido na abertura.
- **GRAVE:** 0 a +18 dB, passo 0,5. **VOLUME:** 0–100% controla o Windows; 100–200% mantém o Windows em 100% e acrescenta 0 a +10 dB.
- Com a janela focada, `B` alterna BYPASS, `R` restaura o grave e `M` alterna o modo mini. `↑`/`↓` fora dos knobs mudam o volume em 5 pontos. Campos de entrada não acionam esses atalhos.
- **BYPASS global** remove todos os efeitos próprios do BassBoost: grave, EQ profissional, preamp extra, canais, ambiente e qualquer inclusão de pitch. O volume mestre continua funcionando.

## Fade in e fade out

Na barra inferior, **FADE IN** e **FADE OUT** movem o volume mestre do Windows por rampa linear. Cada botão tem sua duração ao lado; o FADE IN seco tem também o nível final. As escolhas são lembradas.

- **FADE IN seco (impacto):** de onde o volume está (por exemplo, 50% de repouso) até **100%** ou **90%**, em 0,3 s por padrão (0,1 a 10 s). Ex.: com o som em 30–35%, um toque o leva a 100% quase de imediato.
- **Botão lento (FADE OUT ↔ FADE IN):** o primeiro toque baixa até 0 em 5 s por padrão (2 a 30 s) e guarda o nível de onde saiu; o rótulo passa a **FADE IN**, e o toque seguinte sobe de volta a esse nível na mesma duração. Tocar no meio da rampa inverte o sentido a partir do nível atual.
- **APRESENTADOR:** leva o volume em fade suave até o nível escolhido (30% por padrão; 0 a 100%, de 5 em 5%) em 2 s por padrão (1 a 5 s), para o apresentador falar com a música ao fundo. Acima do nível, baixa e guarda o volume de antes; abaixo dele (por exemplo, depois de um FADE OUT), sobe. Havendo um volume guardado maior que o nível, o botão passa a se chamar **VOLTAR**: o toque seguinte sobe de volta a ele na mesma duração. Depois de um FADE OUT, isso é o volume de antes do FADE OUT. Sem volume guardado (som zerado pelo knob), ele apenas sobe até o nível. O FADE IN de impacto também pode tirar do som ambiente direto para 90% ou 100%.
- Um toque recusado (por exemplo, FADE OUT com o volume já em 0%) não altera nada: o volume guardado e o botão que volta a ele continuam os mesmos.
- Clicar no mesmo botão durante a rampa a interrompe onde está; o botão oposto inverte a partir do nível atual. Mexer no knob de volume cancela a rampa e esquece o nível guardado.
- O fade atua só no volume do Windows (o boost acima de 100% é mantido) e vale para todo o som do sistema, não para um aplicativo específico. Uma mesa de som externa não é afetada. Fechar o BassBoost durante a rampa a conclui de imediato.

## Player (primeira etapa)

A aba **Player** toca músicas do computador sem usar navegador.

- **+ Adicionar músicas** abre o seletor de arquivos (MP3, M4A, AAC, WAV, FLAC, OGG, OPUS; WMA e AC3 não tocam no Electron). A playlist guarda até 500 músicas e é salva em `playlist.json`, na pasta de preferências, então volta ao reabrir. Arquivos movidos ou apagados aparecem como "arquivo não encontrado".
- Controles: tocar/pausar, anterior (volta ao início se passou de 3 s), próxima, barra de progresso com busca, volume do player e **Avançar sozinho** (ligado por padrão).
- O app não copia nem altera os arquivos. Eles são lidos aos poucos por um protocolo interno (`laquila-media://`, com suporte a busca por trechos), então a música não é carregada inteira na memória. O protocolo só serve arquivos que estão na playlist, e a interface nunca recebe os caminhos.
- **Espectro de frequência:** barras de 30 Hz a 16 kHz em escala logarítmica, com marca de pico, abaixo da barra de progresso. O analisador ouve uma cópia do áudio do player (por isso mostra a música mesmo com o volume do player baixo) e não altera a saída do palco. Só desenha enquanto a música toca e a janela está visível. Não mede o som da pré-escuta nem o que sai das caixas.
- **Loop com BPM (como o loop do DJ):** na linha LOOP do Player, informe o **BPM** (botão **Detectar**, **Tap** no ritmo ou digitado), o **Início** (digitado, **Marcar** na posição atual ou **Na batida**, que encaixa no tempo mais próximo depois de detectar) e o **Tamanho** em tempos (4 a 64). O fim é calculado: início + tempos × 60 ÷ BPM (16 tempos a 128 BPM = 7,5 s). O trecho aparece na barra de progresso e fica salvo na playlist.
  - A música com loop toca pelo Web Audio, decodificada inteira na memória (≈ 65 MB por 3 min), e volta ao início do loop na amostra exata, com uma transição de 4 ms para não estalar.
  - O loop vem ligado sempre que a música começa. **LOOP** (ou a tecla **L**) desliga: a música segue normalmente a partir de onde está. Ligar de novo depois de passar do trecho volta direto ao início do loop.
  - A detecção funciona bem em música com batida marcada; se a confiança vier baixa, confira com Tap. A pré-escuta no fone toca a música inteira, sem loop.
- O volume do player é independente do volume do Windows; os FADE IN/OUT do rodapé continuam agindo no volume do Windows.
- **Análise das músicas:** cada música é analisada uma vez, em segundo plano, logo que entra na lista (as que já estavam, ao abrir), uma de cada vez:
  - onde o som começa e termina, pulando o silêncio de intro e de fim, e os silêncios de 4 s ou mais no meio;
  - o nível percebido em **LUFS** (ITU-R BS.1770, o mesmo das plataformas de streaming), para igualar o volume nas trocas;
  - o **BPM**;
  - o **tom** na roda de Camelot da equipe (8A = Lá menor, 8B = Dó maior...), também nos primeiros e nos últimos 30 s, que é o que conta numa troca. A afinação é estimada antes, então músicas em A=432 Hz caem no tom certo.

  A linha da música mostra a etiqueta do tom na cor da roda (tons que combinam têm cores vizinhas) e o BPM; passe o mouse para ver tudo, com a confiança. O resultado fica salvo na `playlist.json` ao lado do loop, sem alterá-lo. A análise não mexe na reprodução, leva de 1 a 3 s por música e só usa memória durante a análise de cada uma. Tom é mais difícil que BPM: confira os de confiança baixa.
- **Troca suave** (ligada por padrão, ao lado de Avançar sozinho, com duração de 2, 3, 5 ou 8 s; padrão 3 s): ao trocar de música (clique na lista, próxima, anterior ou Avançar sozinho), a nova entra no **primeiro som** (a intro muda é pulada) e as duas se misturam com curvas de potência constante, sem afundar o volume no meio.
  - A que sai só começa a baixar quando a nova **já está tocando**; se a nova falhar, a que estava continua no volume cheio. A pista nunca fica sem som na troca.
  - Com Avançar sozinho, a próxima entra **antes do fim do som** da atual (o fim medido pela análise), sem esperar o silêncio do final do arquivo. Um loop ligado segura a música até você desligá-lo.
  - Músicas sem loop usam dois players normais que se revezam; a música com loop usa o motor de loop, então ambiente ↔ abertura também mistura. Duas músicas com loop seguidas ainda trocam direto.
  - Desligada, a troca é direta, como antes. A escolha e a duração são lembradas. O app continua misturando com a janela na bandeja.
- Ainda não existem: arrastar e soltar arquivos, reordenar e gatilhos. São as próximas etapas.

## Saúde do PC (para o evento)

- **RAM no cabeçalho:** o chip "RAM 87%" mostra a memória física em uso (mesma conta do Gerenciador de Tarefas) e muda de cor: verde abaixo de 80%, âmbar de 80%, vermelho a partir de 90%. Clique nele para abrir a aba.
- **Aba Saúde do PC:** barra de RAM com orientação, os seis maiores consumidores de memória, o nome da saída do Palco (P2) e o estado do cabo, as fontes de som abertas nela agora (quem está **tocando**, quem está **mudo**, quais são navegadores), energia e tela, quantos eventos do Windows ainda tocam som e os programas que iniciam com o Windows. Atualiza a cada 3 s com a aba aberta.
- **Silenciar navegadores:** liga o mudo por aplicativo do Windows em Chrome, Edge, Firefox, Brave, Opera, Vivaldi e similares e repete a cada 2 s para pegar abas novas. Não altera o volume mestre nem os fades. Ao desligar ou fechar o aplicativo, os navegadores voltam a tocar.
- Para já abrir com os navegadores silenciados, inicie com o argumento `--silenciar-navegadores` (por exemplo, no atalho).
- Tudo é leitura, exceto o mudo dos navegadores e o palco exclusivo. O aplicativo não fecha programas, não muda o esquema de sons do Windows e não altera a inicialização: só informa.

## Blindagem para o evento

- **Tela e suspensão:** enquanto a janela do app está aberta (não na bandeja), a tela não apaga nem bloqueia por inatividade e o PC não dorme. Na bandeja, o Windows volta a seguir o plano de energia. Políticas da empresa ainda podem forçar o bloqueio.
- **Fechar com música tocando:** o X e o **Sair** da bandeja perguntam antes, porque fechar para o som do palco. **Continuar tocando** é a resposta padrão. Desligar ou reiniciar o Windows não espera a pergunta.
- **Palco exclusivo** (Saúde do PC): só este app toca na saída do palco. Silencia nela os outros aplicativos (Teams, WhatsApp, players) e os sons do Windows, repetindo a cada 2 s. O próprio app nunca é silenciado. Ao desligar ou fechar, devolve o som só a quem ele silenciou; o que você já tinha deixado mudo continua mudo. A escolha é lembrada ao reabrir, e o indicador **PALCO EXCLUSIVO** no cabeçalho mostra que está ligado.
- **Alertas que ficam na tela** até a causa sumir, acima do rodapé (os críticos primeiro):
  - **Cabo do P2 desconectado:** neste notebook, o P2 e os alto-falantes são a mesma saída do Windows, e sem o cabo o som vai para o alto-falante. O driver só informa o cabo enquanto ele está plugado; por isso o alerta vale para um cabo visto plugado que depois saiu, na mesma saída.
  - **Saída do palco desconectada:** a saída escolhida em Palco (P2) sumiu (USB desligado, Bluetooth fora) e a música foi para a saída padrão. Some quando a saída volta.
  - **Saída do palco não encontrada:** o volume está controlando outra saída.
  - **Notebook na bateria:** aviso que pode ser ocultado; volta se o carregador sair de novo.

## EQ profissional

O painel contém dez bandas ISO de 31,5 Hz a 16 kHz (±12 dB, passo 0,5, Q 1,41) e até dez bandas paramétricas PK/LSC/HSC, com frequência de 20 Hz a 20 kHz, ganho ±18 dB e Q 0,1–10. Há Sub (30–80 Hz), Punch (80–200 Hz), médios em 1 kHz, agudos em 8 kHz, HPF, LPF e preamp manual de −20 a +6 dB.

Com os controles novos neutros, o arquivo gerado é idêntico ao da v1, byte a byte. O preamp total inclui boost, proteção de grave, ajuste manual, compensação conservadora dos filtros novos e atenuação do pico do ambiente. Filtros com Fc ≥ 0,45 × taxa de amostragem são omitidos. A curva usa a taxa do dispositivo e mostra EQ e preamp; o ganho calculado da sala aparece separadamente como número.

**Proteção não é limiter.** Não há garantia de ausência de clipping. Com os controles novos neutros, grave +18 dB e volume 200%, a fórmula legada dá preamp −3,5 dB, mas os filtros ainda podem atingir aproximadamente +20,9 dB em 51 Hz. Reduza grave/volume ao ouvir distorção. A curva é uma simulação; não captura nem mede o áudio real.

## Canais

O formato vem de `IAudioClient::GetMixFormat`, sem abrir stream, lido ao iniciar e ao trocar de dispositivo. A máquina verificada informou **estéreo, 2 canais, 48 kHz, máscara 3**. O painel desabilita 5.1, 7.1, LFE e canais inexistentes quando o dispositivo não os oferece. “5.2” é tratado como 5.1: não é um layout adicional do Windows/APO.

Mono, largura de 0–100% e balanço estão implementados. Mono/largura usam somente coeficientes positivos em `Copy`; sua aplicação no APO real permanece **não verificada**. O balanço atenua um dos lados por `Channel`/`Preamp`. Seleções de canais são protegidas por quantidade disponível e encerradas com `Channel: all`. 5.1/7.1 não foram testados em hardware multicanal. Não há 7.1 virtual em fone estéreo nem compressor/limitador.

## Ambientes

Presets sintéticos disponíveis: **Pedreira** (35%), **Ambiente fechado** (30%), **Ópera** (40%) e **Catedral** (30%, cauda truncada em 4 s). São inspirações ajustáveis de ouvido, não medições de salas reais.

As IRs são WAV float32 estéreo, calculadas com ruído de semente fixa, oito bandas de oitava, reflexões e fade-out. Taxas suportadas: **44,1, 48 e 96 kHz**. A intensidade recombina o impulso seco e a cauda; **Nenhum** ou 0% remove a convolução e sua atenuação. Em mono ou taxa sem IR, o ambiente não atua e a interface informa o motivo.

A geração ocorre em worker thread, com cache da cauda e debounce. O app grava primeiro um WAV novo, depois o config atômico; só remove IRs não referenciadas após o commit. **A IR em uso permanece ao fechar**, pois o APO mantém o efeito. Não apague esse WAV enquanto o arquivo `bassboost.txt` o referenciar.

Os testes numéricos confirmam RT60 dos três presets principais em L/R nas três taxas, usando Schroeder T20 ×3, dentro de ±15% em 125/500/2000 Hz e ±25% em 4000 Hz. Isso não valida o caminho real de áudio. **`Convolution` dentro de `If`, latência e carga de CPU do APO com IR de 4 s não foram verificados**: o teste necessário altera temporariamente os filtros do sistema e aguarda confirmação de que o áudio está pausado. Até lá, só a IR da taxa atual é gerada, com regeneração após mudança de taxa; o painel mantém o aviso de não verificado.

## Afinação 432 Hz

A interpretação é A=440 → A=432 Hz (−31,77 cents, razão 0,981818), sem mudar o sample rate. Microfone e saída têm controles independentes, porém **ambos estão Indisponíveis** nesta instalação: a pasta `VSTPlugins` não contém plugin VST2 x64 com export `VSTPluginMain` e não existe medição aprovada de 432 ±1,5 Hz.

O validador de PE está implementado e testado sem executar DLLs. Nenhum plugin foi baixado ou instalado, nenhuma linha VST foi ativada e nenhum `pitch432.txt` ativo foi criado. Um candidato exige autorização para instalação manual em `VSTPlugins`, confirmação dos parâmetros e teste offline com referência 440 Hz. O microfone só poderia chegar a “aplicado, não verificado” após os demais portões; confirmação real exigiria captura consentida, sem gravar em disco. Qualidade, latência não compensada e possível eco com “Ouvir este dispositivo” permanecem não avaliados.

## Preferências, arquivos e desativação

`settings.json` conserva somente `bass`, `boostDb`, `bypass` e `protecao`. O estado novo, global e versionado, fica em `pro.json`, na mesma pasta `app.getPath('userData')` (normalmente `%APPDATA%\BassBoost`). Valores inválidos voltam aos padrões; ações IPC rejeitam números, enums, tamanho e chaves inesperados.

A interface recebe eventos de estado em vez de consultar a cada 300 ms. O Windows é consultado a cada 2 s; mudanças de dispositivo também atualizam o formato. A abertura não aumenta o volume mestre e remove boost salvo se o Windows estiver abaixo de 100%.

Para desativar, ligue **BYPASS antes de fechar**. Remover manualmente apenas `Include: bassboost.txt` também desconecta os efeitos próprios. Fechar o app não desativa o APO nem restaura o volume mestre. Esta edição não muda o `config.txt` automaticamente e não desfaz comentários feitos pela versão anterior.

Arquivos de áudio próprios: `config/bassboost.txt`, `config/bassboost-ir/` e, somente após um portão de pitch aprovado em uma implementação futura, `config/pitch432.txt`. A gravação é atômica, com debounce e retry limitado para bloqueios transitórios do Windows; nunca remove o destino antes de substituir.

## Abrir, gerar e criar o atalho

`iniciar.bat` abre o Electron diretamente com `start` e fecha o CMD. O console pode piscar por um instante; **o `.lnk` é a opção sem console**. Node/npm e instalação são exigidos somente se faltar `node_modules\electron\dist\electron.exe`. Instalação inicial precisa de internet; o runtime e o build desta entrega usam dependências locais.

```powershell
npm.cmd run icone
npm.cmd run dist:dir
npm.cmd run atalho
```

O atalho é criado na Área de Trabalho resolvida pelo Windows, com ícone próprio, diretório de trabalho e descrição. Ele prefere `dist\win-unpacked\BassBoost.exe` apenas se `app.asar` for pelo menos tão novo quanto todos os fontes de runtime e o ícone. Caso contrário, usa `node_modules\electron\dist\electron.exe` com a raiz do projeto como argumento. O portátil só é elegível se também for atual. O script lê os campos do `.lnk` de volta para confirmar o resultado.

**Mover a pasta ou rodar `npm run dist` pode quebrar ou desatualizar o `.lnk`: recrie com `npm run atalho`.** O BAT cria o atalho apenas enquanto faltar `.cache\atalho.txt`. O build tem ícone próprio, mas não possui assinatura digital.

Outros comandos:

```powershell
npm.cmd install                  # somente instalação inicial/reparo, com internet
npm.cmd start                    # desenvolvimento
npm.cmd test
npm.cmd run test:ui
node tests/package-check.cjs
node tests/asar-check.cjs         # worker empacotado com config de teste isolado
node tests/measure-baseline.cjs after-pro.json
npm.cmd run dist                 # portátil opcional, compactação mais lenta
```

Os testes de UI usam APO, volume e userData isolados dentro do projeto. A medição de startup faz somente leituras reais do volume. Não execute `tests/portable-smoke.cjs` da v1 para validar esta edição: ele aponta para o portátil antigo e inicia o app real. Os caches ficam em `.cache/`; a pasta de cache antiga externa foi preservada sem uso pelos novos comandos.

## Estrutura e escopo entregue

```text
src/main/                            processo principal (Electron, Node)
  main.js, preload.js                  janela, IPC, bandeja e push de estado
  library.js, health.js                playlist e saúde do PC
  sistema/                             módulo APO e Core Audio (opcional no futuro perfil Player)
    system-audio.js, volume-bridge.ps1   controller, APO e Core Audio
    ir-dsp.js, ir-store.js, ir-worker.js IR, WAV/FFT, cache e worker
    vst-validator.js                     inspeção PE e detecção de plugin
src/shared/                          lógica pura, usada pelo Node e pela interface (UMD)
  pro-state.js, audio-math.js          validação, EQ e matemática dos knobs
  bpm.js, analysis.js                  BPM e loop, análise das músicas (BPM, tom, LUFS, forma de onda)
  sync.js                              andamento e fase da batida entre dois decks
  studio.js                            quadros da janela Program e plano de sincronia da imagem
  mix-math.js                          EQ por deck (3 bandas, kill) e curva do crossfader
src/renderer/                        interface em pt-BR
  index.html, styles.css
  js/core.js                          DOM, ponte com o main, mensagens e alertas (window.Laquila)
  js/loop-engine.js                    motor de loop em Web Audio
  js/health.js                         Saúde do PC, chip de RAM e Palco exclusivo
  js/profile.js                        perfis (Player, Eventos, Pro) e modo mini
  js/mixer.js                          grafo de áudio único: faders, barramento, volume do player e analisador
  js/player.js                         decks (dois <audio> e o LoopEngine), Troca suave e transporte (L.player)
  js/playlist.js                       lista de músicas, progresso e análise em segundo plano
  js/spectrum.js                       espectro do deck ativo
  js/outputs.js                        saídas do palco e do fone, pré-escuta
  js/loop-editor.js                    editor do loop da música atual
  js/mixer-panel.js                    aba Mixer: dois decks, forma de onda, tempo, SYNC, EQ e crossfader
  js/studio.js                         aba Estúdio: Preview, Program, Take e cenas
  js/program.js, program.html          janela Program (só imagem)
  js/app.js                            knobs, EQ, canais, ambientes e preparação do APO
build/icon.ico                       sete imagens PNG, 16 a 256 px
scripts/                             gerar-icone, build, install-electron e criar-atalho.ps1
iniciar.bat                          abertura (na raiz, para dar duplo clique)
tests/                               testes (qa-artifacts/ é gerado por eles e fica fora do git)
docs/QA.md, docs/qa/                 resultados, medições e capturas de referência
package.json, package-lock.json, .npmrc
dist/win-unpacked/                   pacote atualizado completo
```

Extras não incluídos: presets JSON/importação/exportação, A/B, delay, mudo/solo por canal e ambientes Estádio, Casa de show, Cinema, Banheiro e Voz/podcast. O núcleo profissional, knobs circulares, empacotamento, canais e ambientes descritos estão implementados; os portões sem evidência continuam declarados como indisponíveis/não verificados.

Resultados, medições antes/depois e caminho efetivo do atalho: **[docs/QA.md](docs/QA.md)**.

Referências: [configuração e escopos do Equalizer APO](https://sourceforge.net/p/equalizerapo/wiki/Configuration%20reference/), [Core Audio](https://learn.microsoft.com/en-us/windows/win32/api/endpointvolume/nn-endpointvolume-iaudioendpointvolume), [GetMixFormat](https://learn.microsoft.com/en-us/windows/win32/api/audioclient/nf-audioclient-iaudioclient-getmixformat), [biquads W3C](https://www.w3.org/TR/audio-eq-cookbook/).
