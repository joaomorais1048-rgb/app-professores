exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  try {
    const { ano, tipo, disciplina, tema, adaptada } = JSON.parse(event.body);
    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey) {
      return {
        statusCode: 500,
        body: JSON.stringify({ error: 'Chave GEMINI_API_KEY não configurada no Netlify.' })
      };
    }

    const prompt = `Cria um(a) ${tipo} de ${disciplina} para o ${ano} sobre o tema: "${tema}".
- Escreve estritamente em Português de Portugal (PT-PT), alinhado com as Aprendizagens Essenciais.
- Inclui cabeçalho (Nome, Turma, Data), perguntas bem estruturadas e espaço para respostas.
${adaptada ? '- Inclui também uma secção com versão adaptada para alunos com dificuldades de aprendizagem.' : ''}
- Devolve APENAS código HTML limpo (usando h2, h3, p, ol, li, strong), sem tags <html> ou <body>.`;

    const response = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
      
    
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }]
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      return {
        statusCode: 500,
        body: JSON.stringify({ error: data.error?.message || 'Erro na API do Gemini.' })
      };
    }

    const texto = data.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!texto) {
      return {
        statusCode: 500,
        body: JSON.stringify({ error: 'A IA não devolveu texto.' })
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
      body: JSON.stringify({ error: err.message })
    };
  }
};
