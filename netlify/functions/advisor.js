const { response, corsHeaders, buildPerformanceAdvisor } = require('./shared/hourlyEngine');

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders(), body: '' };
  }

  try {
    const advisor = await buildPerformanceAdvisor();
    return response(200, { ok: true, app_name: 'Hourly Engine', advisor });
  } catch (error) {
    return response(500, {
      ok: false,
      app_name: 'Hourly Engine',
      error: error.message || String(error)
    });
  }
};
