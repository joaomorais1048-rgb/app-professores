exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Método não permitido' };
  }

  try {
    const { ano, tipo, disciplina, tema, adaptada } = JSON.parse(event.body);
    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey) {
      return { statusCode: 500, body: JSON.stringify({ erro: 'Chave da API não configurada no Netlify.' }) };
    }

    const prompt = `És um professor experiente em Portugal. Cria um(a) ${tipo} de ${disciplina} para o ${ano} sobre o tema: "${tema}".
Regras obrigatórias:
- Escreve estritamente em Português de Portugal (PT-PT) e alinhado com as Aprendizagens Essenciais.
- Inclui cabeçalho (Nome, Turma, Data), 5 a 6 questões variadas (escolha múltipla, verdadeiro/falso e resposta curta) e no final uma secção separada com a "Grelha de Correção".
${adaptada ? '- Inclui também uma secção no final com uma "Versão Adaptada" (enunciados mais simples e diretos para alunos com dificuldades).' : ''}
- Devolve APENAS código HTML limpo (usando <h2>, <h3>, <p>, <ol>, <li>, <hr>), sem blocos de markdown (\`\`\`html) nem texto fora da ficha.`;

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }]
        })
      }
    );

    const data = await response.json();
    const texto = data.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!texto) {
      return { statusCode: 500, body: JSON.stringify({ erro: 'A IA não devolveu resposta.' }) };
    }

    const htmlLimpo = texto.replace(/```html|```/g, '').trim();

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ html: htmlLimpo })
    };
  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ erro: err.message }) };
  }
};
