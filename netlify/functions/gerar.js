exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  try {
    const body = JSON.parse(event.body);
    const {
      modo = 'criar',
      ano,
      tipo,
      disciplina,
      tema,
      adaptada,
      criterios,
      escala = '0 a 100%',
      enunciado,
      respostas,
      imagemBase64,
      imagemMime
    } = body;

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return {
        statusCode: 500,
        body: JSON.stringify({ error: 'Chave GEMINI_API_KEY não configurada no Netlify.' })
      };
    }

    let prompt = '';

    if (modo === 'corrigir') {
      prompt = `Atua como um professor exigente e construtivo em Portugal (PT-PT).
Corrige o seguinte teste de ${disciplina || 'disciplina não indicada'} (${ano || 'ensino básico/secundário'}).
- Escala de classificação: ${escala}.
${enunciado ? `- Enunciado / Critérios do professor:\n${enunciado}` : ''}
${respostas ? `- Respostas do aluno:\n${respostas}` : ''}
${imagemBase64 ? '- Analisa cuidadosamente a imagem anexada com o teste/respostas do aluno.' : ''}

Devolve a correção em Português de Portugal (PT-PT) com:
1. Classificação final sugerida (na escala ${escala}).
2. Correção pergunta a pergunta (pontos atribuídos, o que está certo e o que falta/errou).
3. Comentário pedagógico curto e construtivo para o aluno.
- Devolve APENAS código HTML limpo (usando h2, h3, p, ul, ol, li, strong, table, tr, th, td), sem tags <html> ou <body>.`;
    } else {
      prompt = `Cria um(a) ${tipo} de ${disciplina} para o ${ano} sobre o tema: "${tema || 'baseado na imagem anexada'}".
- Escreve estritamente em Português de Portugal (PT-PT), alinhado com as Aprendizagens Essenciais.
- Inclui cabeçalho formal (Escola, Nome, N.º, Turma, Data, Avaliação), perguntas variadas e bem estruturadas e espaço para respostas.
${imagemBase64 ? '- Usa o conteúdo da imagem do manual anexada como base principal das perguntas.' : ''}
${criterios ? `- No final, numa secção separada chamada "Critérios de Correção e Cotações", inclui as respostas esperadas e a distribuição de cotações (total na escala ${escala}).` : ''}
${adaptada ? '- Inclui também uma secção separada com "Versão Adaptada" (linguagem simplificada e apoio visual/estrutural para alunos com dificuldades de aprendizagem).' : ''}
- Devolve APENAS código HTML limpo (usando h2, h3, p, ul, ol, li, strong, hr, table, tr, th, td), sem tags <html> ou <body>.`;
    }

    const parts = [{ text: prompt }];
    if (imagemBase64) {
      parts.push({
        inline_data: {
          mime_type: imagemMime || 'image/jpeg',
          data: imagemBase64
        }
      });
    }

    const modelos = [
      'gemini-3.5-flash-lite',
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite'
    ];

    let texto = null;

    for (const modelo of modelos) {
      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey
            },
            body: JSON.stringify({ contents: [{ parts }] })
          }
        );

        const data = await response.json();
        if (response.ok && data.candidates?.[0]?.content?.parts?.[0]?.text) {
          texto = data.candidates[0].content.parts[0].text;
          break;
        }
      } catch (_) {
        // tenta o modelo seguinte
      }
    }

    if (!texto) {
      return {
        statusCode: 503,
        body: JSON.stringify({
          error: 'Os servidores de IA estão temporariamente ocupados. Tenta novamente dentro de alguns segundos.'
        })
      };
    }

    const htmlLimpo = texto.replace(/```html|```/g, '').trim();

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ficha: htmlLimpo, html: htmlLimpo })
    };
  } catch (err) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: 'Ocorreu um erro inesperado. Tenta novamente.' })
    };
  }
};
