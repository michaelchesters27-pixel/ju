const { response, corsHeaders, getRecentIdeas, getRecentScans, buildPerformanceAdvisor } = require('./shared/hourlyEngine');

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders(), body: '' };
  }

  try {
    const limit = Number(event.queryStringParameters?.limit || 100);
    const [ideas, scans, advisor] = await Promise.all([
      getRecentIdeas(limit),
      getRecentScans(limit),
      buildPerformanceAdvisor()
    ]);
    return response(200, {
      ok: true,
      app_name: 'Hourly Engine',
      advisor,
      recent_ideas: ideas,
      recent_scans: scans
    });
  } catch (error) {
    return response(500, {
      ok: false,
      app_name: 'Hourly Engine',
      error: error.message || String(error)
    });
  }
};
