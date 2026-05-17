const {
  response,
  corsHeaders,
  getLocalParts,
  getPhase,
  secondsToNextPhase,
  getSettings,
  getRecentIdeas,
  getRecentScans,
  isCoolingOff,
  buildPerformanceAdvisor,
  DEFAULT_TZ
} = require('./shared/hourlyEngine');

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders(), body: '' };
  }

  try {
    const timeZone = process.env.APP_TIMEZONE || DEFAULT_TZ;
    const localParts = getLocalParts(new Date(), timeZone);
    const phaseInfo = getPhase(localParts.minuteNumber);
    const settings = await getSettings();
    const [ideas, scans, cooling, advisor] = await Promise.all([
      getRecentIdeas(50),
      getRecentScans(30),
      isCoolingOff(settings.cooling_off_minutes),
      buildPerformanceAdvisor()
    ]);

    return response(200, {
      ok: true,
      app_name: 'Hourly Engine',
      app_timezone: timeZone,
      local_date: localParts.localDate,
      local_time: localParts.localTime,
      hour_key: localParts.hourKey,
      phase: phaseInfo.phase,
      phase_label: phaseInfo.label,
      phase_description: phaseInfo.description,
      seconds_to_next_phase: secondsToNextPhase(localParts.minuteNumber, localParts.secondNumber),
      settings,
      cooling,
      advisor,
      latest_scan: scans[0] || null,
      latest_idea: ideas[0] || null,
      recent_scans: scans,
      recent_ideas: ideas
    });
  } catch (error) {
    return response(500, {
      ok: false,
      app_name: 'Hourly Engine',
      error: error.message || String(error)
    });
  }
};
