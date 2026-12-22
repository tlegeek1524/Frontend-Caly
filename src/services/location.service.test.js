import test from 'node:test';
import assert from 'node:assert/strict';

const DEFAULT_FOOD_LOCATION = {
  latitude: 13.7563,
  longitude: 100.5018,
  accuracy: 0,
  sourceType: 'default_no_location',
};

// Mirrors getCurrentGpsCoordinates logic in location.service.ts for Node unit testing
async function runGetCurrentGps(geoMock, options = {}) {
  if (!geoMock) {
    return {
      success: false,
      errorType: 'unsupported',
      message: 'เบราว์เซอร์ของคุณไม่รองรับการระบุตำแหน่ง (Geolocation)',
    };
  }
  const tryGetPosition = (enableHighAccuracy, timeout, maxAge) =>
    new Promise((resolve, reject) => {
      geoMock.getCurrentPosition(resolve, reject, { enableHighAccuracy, timeout, maxAge });
    });
  try {
    const pos = await tryGetPosition(true, options.timeout ?? 15000, 60000);
    return {
      success: true,
      coords: {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
      },
    };
  } catch (err) {
    if (err.code === 1) {
      return {
        success: false,
        errorType: 'denied',
        message: 'กรุณาเปิดสิทธิ์ Location ใน Browser หรือการตั้งค่าอุปกรณ์',
      };
    }
    try {
      const fallbackPos = await tryGetPosition(false, 15000, 300000);
      return {
        success: true,
        coords: {
          latitude: fallbackPos.coords.latitude,
          longitude: fallbackPos.coords.longitude,
          accuracy: fallbackPos.coords.accuracy,
        },
      };
    } catch (secondErr) {
      let errorType = 'unknown';
      if (secondErr.code === 1) errorType = 'denied';
      else if (secondErr.code === 2) errorType = 'unavailable';
      else if (secondErr.code === 3) errorType = 'timeout';
      return { success: false, errorType };
    }
  }
}

async function runUploadFoodLocation(payload, fetchImpl) {
  const latitude = Number(payload.latitude ?? payload.lat);
  const longitude = Number(payload.longitude ?? payload.lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return {
      success: false,
      locatRefId: null,
      error: 'พิกัดตำแหน่งไม่ถูกต้อง (latitude/longitude)',
    };
  }
  const accuracy = payload.accuracy_m !== undefined ? Number(payload.accuracy_m) : undefined;
  const lineUid = payload.line_uid?.toString() || payload.user_id?.toString() || '';
  const sourceType = payload.source_type;

  const query = new URLSearchParams({
    lat: String(latitude),
    lng: String(longitude),
    latitude: String(latitude),
    longitude: String(longitude),
    line_uid: lineUid,
    ...(accuracy !== undefined && { accuracy_m: String(accuracy) }),
    ...(sourceType && { source_type: sourceType }),
  });

  const headers = {
    'Content-Type': 'application/json',
    accept: 'application/json',
    'x-latitude': String(latitude),
    'x-longitude': String(longitude),
    'x-line-uid': lineUid,
    ...(accuracy !== undefined && { 'x-accuracy-m': String(accuracy) }),
    ...(sourceType && { 'x-source-type': sourceType }),
  };

  const response = await fetchImpl(`/api/upload-location?${query.toString()}`, {
    method: 'POST',
    headers,
  });

  if (!response.ok) {
    const errRes = await response.json().catch(() => ({}));
    return { success: false, locatRefId: null, error: errRes?.message || `Error ${response.status}` };
  }
  const res = await response.json();
  const locatRefId = res.locat_ref_id !== undefined && res.locat_ref_id !== null
    ? String(res.locat_ref_id)
    : null;
  return { success: true, locatRefId };
}

test('location: DEFAULT_FOOD_LOCATION has valid finite Bangkok coords and marker', () => {
  assert.equal(Number.isFinite(DEFAULT_FOOD_LOCATION.latitude), true);
  assert.equal(Number.isFinite(DEFAULT_FOOD_LOCATION.longitude), true);
  assert.equal(DEFAULT_FOOD_LOCATION.sourceType, 'default_no_location');
});

test('location: returns unsupported when geolocation API missing', async () => {
  const res = await runGetCurrentGps(null);
  assert.equal(res.success, false);
  assert.equal(res.errorType, 'unsupported');
});

test('location: returns coords when high accuracy succeeds', async () => {
  const mock = {
    getCurrentPosition(ok) {
      ok({ coords: { latitude: 13.7, longitude: 100.5, accuracy: 12 } });
    },
  };
  const res = await runGetCurrentGps(mock);
  assert.equal(res.success, true);
  assert.equal(res.coords.latitude, 13.7);
  assert.equal(res.coords.longitude, 100.5);
});

test('location: returns denied with platform-agnostic message on PERMISSION_DENIED', async () => {
  const mock = {
    getCurrentPosition(_ok, fail) {
      fail({ code: 1, message: 'User denied Geolocation' });
    },
  };
  const res = await runGetCurrentGps(mock);
  assert.equal(res.success, false);
  assert.equal(res.errorType, 'denied');
  assert.equal(res.message.includes('Mac'), false);
});

test('location: falls back to standard accuracy when high accuracy times out', async () => {
  let calls = 0;
  const mock = {
    getCurrentPosition(ok, fail) {
      calls += 1;
      if (calls === 1) fail({ code: 3, message: 'Timeout' });
      else ok({ coords: { latitude: 13.75, longitude: 100.52, accuracy: 80 } });
    },
  };
  const res = await runGetCurrentGps(mock);
  assert.equal(res.success, true);
  assert.equal(calls, 2);
});

test('location: returns timeout when both attempts time out', async () => {
  const mock = {
    getCurrentPosition(_ok, fail) {
      fail({ code: 3, message: 'Timeout' });
    },
  };
  const res = await runGetCurrentGps(mock);
  assert.equal(res.success, false);
  assert.equal(res.errorType, 'timeout');
});

test('upload: rejects NaN or Infinity coordinates without calling fetch', async () => {
  let called = false;
  const fetchMock = async () => {
    called = true;
    return { ok: true, json: async () => ({}) };
  };
  const resNaN = await runUploadFoodLocation({ lat: NaN, lng: 100.5 }, fetchMock);
  const resInf = await runUploadFoodLocation({ lat: 13.7, lng: Infinity }, fetchMock);
  assert.equal(resNaN.success, false);
  assert.equal(resInf.success, false);
  assert.equal(called, false);
});

test('upload: sends source_type=default_no_location in query and x-source-type header', async () => {
  let capturedUrl = '';
  let capturedHeaders = {};
  const fetchMock = async (url, init) => {
    capturedUrl = url;
    capturedHeaders = init.headers;
    return { ok: true, json: async () => ({ locat_ref_id: 'LOC-999' }) };
  };
  const res = await runUploadFoodLocation(
    {
      line_uid: 'U123',
      latitude: DEFAULT_FOOD_LOCATION.latitude,
      longitude: DEFAULT_FOOD_LOCATION.longitude,
      accuracy_m: DEFAULT_FOOD_LOCATION.accuracy,
      source_type: DEFAULT_FOOD_LOCATION.sourceType,
    },
    fetchMock
  );
  assert.equal(res.success, true);
  assert.equal(res.locatRefId, 'LOC-999');
  assert.equal(capturedUrl.includes('source_type=default_no_location'), true);
  assert.equal(capturedHeaders['x-source-type'], 'default_no_location');
});

test('upload: handles non-OK HTTP response cleanly', async () => {
  const fetchMock = async () => ({
    ok: false,
    status: 500,
    json: async () => ({ message: 'Server error' }),
  });
  const res = await runUploadFoodLocation(
    { line_uid: 'U123', latitude: 13.75, longitude: 100.5, source_type: 'web' },
    fetchMock
  );
  assert.equal(res.success, false);
  assert.equal(res.locatRefId, null);
  assert.equal(res.error, 'Server error');
});
