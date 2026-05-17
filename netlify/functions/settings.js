const { response, corsHeaders, getSettings, updateSettings } = require('./shared/hourlyEngine');

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders(), body: '' };
  }

  try {
    if (event.httpMethod === 'GET') {
      const settings = await getSettings();
      return response(200, { ok: true, app_name: 'Hourly Engine', settings });
    }

    if (event.httpMethod !== 'POST') {
      return response(405, { ok: false, error: 'Method not allowed.' });
    }

    const body = event.body ? JSON.parse(event.body) : {};
    const result = await updateSettings(body);
    if (!result.ok) {
      return response(500, { ok: false, error: result.error || 'Could not save settings.' });
    }
    return response(200, { ok: true, app_name: 'Hourly Engine', settings: Array.isArray(result.data) ? result.data[0] : result.data });
  } catch (error) {
    return response(500, {
      ok: false,
      app_name: 'Hourly Engine',
      error: error.message || String(error)
    });
  }
};
