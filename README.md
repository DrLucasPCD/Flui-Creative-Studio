# Flui Creative Studio

Editor de vídeo multifaixa com legendas sincronizadas, pensado para criação rápida no desktop e no iPhone. O processamento acontece localmente no navegador e o projeto pode ser publicado como PWA no Netlify.

## O que o editor faz

### Vídeo, imagem e timeline

- Une vídeos e imagens em uma trilha visual unificada.
- Permite várias trilhas de vídeo/imagem e várias trilhas de áudio.
- Adiciona arquivos diretamente na trilha escolhida pelo botão `+`.
- Aceita vídeo, imagem, áudio e vídeo com áudio extraído para uma trilha de áudio.
- Permite mover, duplicar, dividir, excluir e selecionar cada clipe individualmente.
- Permite ampliar a timeline de `1x` a `8x`, mantendo o cursor como referência e exibindo mais quadros para ajustes precisos.
- Exibe e oculta cada trilha separadamente.
- Cria sobreposição quando dois clipes ocupam o mesmo intervalo da timeline.
- Usa encaixe magnético para aproximar clipes e escolher transições em uma junção específica.
- Oferece alças de início e fim para aparagem não destrutiva de vídeo, imagem e áudio.
- Ajusta automaticamente a duração da trilha quando uma imagem é estendida ou encurtada no final.
- Permite volume de 0% a 200%, velocidade de 0,25x a 5x e fade in/fade out por clipe.
- Mantém áudio extraído vinculado à velocidade do vídeo de origem, com opção de desvincular.
- Permite narração pelo microfone do dispositivo e sincronização opcional de legendas com a narração.

### Legendas

- Mantém o roteiro e a sincronização existentes sem depender do reconhecimento automático.
- Oferece geração opcional de legenda automática pelo áudio do vídeo.
- Permite revisar texto, início, fim e encadeamento dos trechos.
- Inclui os modos Frase, Palavra e Palavra ativa (realce sincronizado com a fala).
- Mantém o modo `Editorial automático`, que escolhe uma palavra de impacto dentro da própria legenda.
- Oferece composições opcionais `Empilhada`, `Impacto livre` e `Editorial`, formadas por Leitura, Impacto e Apoio.
- Permite editar texto, início, fim, escala e posição de cada parte da composição separadamente.
- Permite mover a composição inteira e estender uma parte por várias legendas sem alterar a sincronização original.
- Aplica entrada e saída suaves, escala, deslocamento curto e destaque cinético sem alterar os tempos originais.
- Permite escolher fonte, tamanho, alinhamento, cor do texto, cor da palavra de destaque, fundo, sombra, contorno e espaçamento.
- Usa composições independentes para vídeos verticais e horizontais, com áreas seguras para redes sociais.
- Exibe guias de alinhamento para facilitar o posicionamento magnético no centro do vídeo.
- Permite excluir somente a legenda selecionada pelo teclado `Delete` no computador ou pelo botão no iPhone.

As famílias tipográficas incluem opções clássicas, modernas, editoriais, condensadas, monoespaçadas e fontes com personalidade, usando fontes instaladas no sistema quando disponíveis.

### Legendar sem roteiro

1. Abra o vídeo e entre em **Roteiro → Legendar sem roteiro**. O campo de texto pode ficar vazio. O Whisper Base é a opção inicial mais leve. O Whisper Small consome mais memória e pode demorar mais. Na primeira utilização, cada modelo requer seu próprio download, de aproximadamente 80 MB ou 270 MB.
2. Em **Legenda → Palavra ativa**, confira o destaque sincronizado. O editor usa tempos por palavra quando disponíveis e estima os intervalos ausentes a partir das pausas e do tamanho das palavras. Música, ruído e falas sobrepostas podem prejudicar a estimativa.
3. Clique em um trecho da timeline para abrir **Revisão**. Acerte o texto e os limites de uma fala curta antes de selecionar **Salvar exemplo de voz**. A memória experimental compara o som da legenda inteira com exemplos salvos neste navegador. Use frases que você costuma repetir, de 0,3 a 8 segundos de áudio original.
4. Em novas transcrições, os trechos com sugestão ganham uma marca amarela. Confira a frase em **Revisão** e clique em **Usar sugestão** para aceitá-la. A memória depende da semelhança e dos limites da gravação. Ela não identifica quem fala nem treina o Whisper para reconhecer palavras inéditas.
5. Em **Roteiro → Minha voz**, remova exemplos ou cadastre trocas de palavras ou expressões inteiras, uma por linha, como `saranpo => sarampo`. Essas regras são aplicadas automaticamente nas próximas transcrições de vídeo e de narração. Confira nomes, termos técnicos e números antes de exportar.

Use **Importar SRT ou VTT** com o vídeo aberto para carregar legendas nos tempos da linha do tempo atual. Se o vídeo já exibe texto gravado na imagem, prefira a versão sem esse texto para evitar legendas duplicadas.

Com um texto pronto, **Sincronizar pelas pausas** estima os tempos usando a intensidade do áudio e o comprimento das palavras. **Distribuir pela duração** mantém a sincronização simples. Nenhum desses dois comandos exige o modelo.

### Ajustar o Whisper à sua voz no Mac

No Mac com Apple Silicon, instale as dependências e inicie o editor local.

```sh
python3 -m venv .venv-voice
.venv-voice/bin/python -m pip install -r scripts/voice-requirements.txt
.venv-voice/bin/python scripts/voice_editor.py
```

Abra [o editor local](http://127.0.0.1:4321/). Em **Revisão**, corrija a legenda e os limites de uma fala e clique em **Adicionar ao treinamento**. Se já tiver o vídeo e a legenda sincronizada, importe-os com o FFmpeg instalado.

```sh
.venv-voice/bin/python scripts/voice_editor.py --importar "gravação.mp4" "legenda-revisada.srt"
```

Em **Roteiro → Treinar com minha voz**, clique em **Treinar modelo**. Com uma gravação, o editor faz um teste preliminar com os 20% finais dos trechos distintos sem sobreposição, arredondados para cima. Com várias gravações, o editor reserva uma inteira para a avaliação e exclui do treino textos repetidos nessa gravação. O painel compara os erros de palavras do Whisper Small original com os do modelo ajustado. Quando há menos erros nos trechos reservados, **Modelo da minha voz** fica disponível em **Reconhecimento em português** para os próximos vídeos sem roteiro. A contagem soma omissões, substituições e inserções, por isso pode superar o número de palavras. Uma redução pode indicar menos repetições mesmo quando o reconhecimento ainda é ruim. Revise cada frase. O resultado no mesmo vídeo é preliminar.

Se já houver um modelo pessoal ativo, o editor compara as duas versões nas mesmas falas reservadas. Só troca o modelo quando o novo tem menos erros que o atual e que o Whisper original.

O treinamento e a transcrição ocorrem no Mac. O conjunto de treino, incluindo os excertos de áudio e textos que você adicionou, fica em `~/Library/Application Support/Flui/Minha voz`. Remover um trecho também descarta o ajuste anterior. Para treinar novamente, use o painel. A primeira execução pode baixar os pesos do Whisper Small (cerca de 480 MB).

### Usar o ajuste no navegador ou no celular

1. No editor local do Mac, em **Roteiro → Treinar com minha voz**, confira os resultados do último teste. Quando houver um modelo pessoal ativo, **Exportar modelo experimental** cria o arquivo `Minha-voz.fluivoz`. Ele contém os parâmetros do ajuste e uma soma de verificação. Guarde esse arquivo pessoal em local privado.
2. Para usar outro dispositivo, transfira o arquivo de forma privada, por exemplo pelo AirDrop. Abra o site e escolha **Roteiro → Minha voz → Abrir modelo de voz**. A opção **Voz importada** é selecionada ao abrir o arquivo.
3. Abra o vídeo e clique em **Legendar sem roteiro**. O processamento usa o Whisper Small do navegador. O primeiro uso requer o download do modelo base. Em dispositivos com pouca memória, a transcrição pode falhar. A versão do navegador usa pesos quantizados e pode gerar resultados diferentes dos testes no Mac. Revise a legenda antes de exportar.
4. Para descarregar o ajuste, clique em **Remover modelo desta aba** ou recarregue a página. O editor não inclui os parâmetros no projeto, no cache da aplicação ou no armazenamento local do navegador. Os arquivos transferidos ficam nos dispositivos até você apagá-los.

O site funciona sem conexão com o servidor do Mac. O treino e a exportação do ajuste exigem o servidor local. A importação não envia o arquivo de voz a um servidor. O arquivo usa o formato FLUIV002 e requer o Whisper Small e a integração com Transformers.js 3.8.1. Ao atualizar a biblioteca, verifique a chamada ao encoder em `voice-adapter.js`.

Para testar, execute `node --test tests/speech.test.cjs` e, no Mac com o ambiente de voz instalado, `PYTHONPATH=scripts .venv-voice/bin/python -m unittest discover -s tests`.

### Grade e composição

- Oferece grade livre ou presets para 2, 3 e 4 vídeos simultâneos.
- Inclui proporções `Original`, `9:16`, `16:9`, `1:1` e `4:5`, refletidas na prévia e na exportação.
- Permite reposicionar cada vídeo dentro da sua célula da grade arrastando a célula ou usando as setas do teclado.
- Mantém o enquadramento escolhido na prévia e no arquivo exportado.
- Permite redimensionar vídeos sobrepostos pela alça de canto ou por gesto de pinça no iPhone.
- Preserva as camadas e o áudio correspondente quando vídeos são colocados em trilhas diferentes.

### Cor e filtros

- Inclui filtros com miniaturas para comparação rápida.
- Permite escolher filtro, intensidade e ajustes de cor separadamente para cada vídeo.
- Oferece chaves opcionais para aplicar o filtro/LUT ou os ajustes de cor a todos os vídeos da mesma trilha.
- Organiza os filtros por coleções e permite buscar pelo nome.
- Permite importar LUTs 3D `.cube`, visualizar o resultado e ajustar a intensidade.
- Inclui ajustes de exposição, brilho, contraste, saturação, brilho da cor, temperatura, calor, matiz, realces, sombras e ponto preto.
- Oferece botão para redefinir os ajustes de cor.
- Aplica filtros, LUTs e ajustes também no vídeo exportado.

### Transições e cortes

- Permite corte por intervalo e divisão no cursor em qualquer trilha.
- Oferece transições Seco, Fundido, Flash e Zoom.
- Permite escolher a transição diretamente no indicador da junção.
- Mantém cortes e vazios independentes por trilha, sem criar conteúdo duplicado ao escolher uma transição.
- Permite desfazer cortes e recuperar trechos aparados.

## Exportação

O exportador oferece:

- 720p, 1080p e até 4K, quando o dispositivo e o navegador suportarem;
- 24, 30 ou 60 FPS;
- proporções Original, 9:16, 16:9, 1:1 e 4:5;
- SDR/sRGB consistente entre prévia e arquivo final;
- vídeo com legendas incorporadas;
- opção, ativada por padrão, para anexar o comercial do Flui Creative Studio ao final;
- escolha automática do comercial vertical ou horizontal conforme a proporção final do projeto;
- bloqueio das legendas e composições editoriais assim que o comercial começa;
- formatos SRT, VTT e JSON para exportar as legendas separadamente.

Em navegadores compatíveis, o caminho otimizado usa WebCodecs e Mediabunny para codificar cada arquivo da sequência em uma única passagem, quadro a quadro e com timestamps constantes. O áudio de vídeos MP4/MOV também é decodificado pelo Mediabunny antes da mixagem offline, evitando que o Safari/iPhone descarte silenciosamente o áudio da parte editada. A mixagem respeita trilhas, cortes, volumes, velocidades, fades e áudios dos vídeos sobrepostos. Isso mantém a barra de progresso, os quadros e o áudio sincronizados nas junções e também com múltiplos vídeos na grade.

Se o navegador não oferecer os recursos necessários, o editor usa um caminho de compatibilidade em tempo real e informa o estado no modal de exportação. A opção HDR experimental foi removida porque navegadores não preservam com segurança os metadados dinâmicos de Dolby Vision durante a composição em canvas; a exportação SDR mantém LUTs, filtros e cores das legendas previsíveis no iPhone e no desktop.

## Privacidade e armazenamento

- Vídeos, imagens, áudios e LUTs ficam no dispositivo e não são enviados para um servidor.
- Os ajustes do projeto são salvos localmente.
- Por segurança do navegador, arquivos locais precisam ser selecionados novamente após recarregar a página.
- O navegador pode guardar os modelos baixados em cache. A transcrição roda localmente.
- Ao salvar um exemplo, a memória guarda o texto e características acústicas do trecho no armazenamento local do navegador, até 40 exemplos. Não guarda a gravação na memória de exemplos. As regras e os exemplos ficam disponíveis para outros projetos na mesma origem e ficam fora do JSON exportado. Limpar os dados do site remove essa memória.

## PWA e iPhone

O editor funciona como Progressive Web App. No iPhone, a interface mantém prévia, controles, timeline, trilhas e painel de ferramentas em uma única tela, usando rolagem interna somente onde necessário. Também oferece prévia em tela cheia e controles de projeto para proporção, resolução e FPS.

No desktop, `←/→` move o cursor da timeline pelo passo atual, inicialmente `0,2 s`, e `↑/↓` aumenta ou diminui esse passo em `0,1 s`. No Mac, `Option + seta` reposiciona a legenda ou o vídeo selecionado na grade. Pressione `S` para dividir somente o vídeo selecionado no cursor. O cursor também pode ser arrastado diretamente com mouse ou toque.

## Executar localmente

Sirva a pasta com qualquer servidor de arquivos estáticos:

```sh
python3 -m http.server 4173
```

Abra `http://localhost:4173` no navegador.

## Publicar no Netlify

O arquivo `netlify.toml` publica a raiz do projeto sem etapa de compilação. O `service-worker.js` mantém os arquivos principais e o runtime de exportação disponíveis para uso como PWA, inclusive após o primeiro carregamento.

## Estrutura principal

- `index.html`: estrutura do editor e controles.
- `styles.css`: layout desktop, responsividade e interface do iPhone.
- `app.js`: estado do projeto, timeline, prévia, legendas, filtros, áudio e exportação.
- `speech-captions.js` e `voice-memory.js` tratam os tempos, as correções e a comparação acústica local.
- `filters/`: catálogo e arquivos de filtros/LUT.
- `assets/`: comerciais vertical e horizontal usados opcionalmente na exportação.
- `vendor/`: dependências locais, incluindo Mediabunny para exportação.
- `manifest.webmanifest`: configuração de instalação do PWA.
- `service-worker.js`: cache offline e atualização da versão publicada.
