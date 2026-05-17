const { response, corsHeaders, runHourlyScan } = require('./shared/hourlyEngine');

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders(), body: '' };
  }

  try {
    const result = await runHourlyScan();
    return response(result.ok ? 200 : 500, result);
  } catch (error) {
    return response(500, {
      ok: false,
      app_name: 'Hourly Engine',
      error: error.message || String(error)
    });
  }
};
