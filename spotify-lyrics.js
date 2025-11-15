addEventListener('fetch', event => {
  event.respondWith(handleRequest(event.request))
})

const TOKEN_URL = 'https://open.spotify.com/api/token'
const LYRICS_URL = 'https://spclient.wg.spotify.com/color-lyrics/v2/track/'
const SERVER_TIME_URL = 'https://open.spotify.com/api/server-time'
const SECRET_KEY_URL = 'https://github.com/xyloflake/spot-secrets-go/blob/main/secrets/secretDict.json?raw=true'
const DEFAULT_SP_DC = "AQAO1j7bPbFcbVh5TbQmwmTd_XFckJhbOipaA0t2BZpViASzI6Qrk1Ty0WviN1K1mmJv_hV7xGVbMPHm4-HAZbs3OXOHSu38Xq7hZ9wqWwvdZwjiWTQmKWLoKxJP1j3kI7-8eWgVZ8TcPxRnXrjP3uDJ9SnzOla_EpxePC74dHa5D4nBWWfFLdiV9bMQuzUex6izb12gCh0tvTt3Xlg"

async function handleRequest(request) {
  const url = new URL(request.url)
  
  if (request.method !== 'GET') {
    return new Response(JSON.stringify({
      status_code: 400,
      developer: 'El Impaciente',
      telegram_channel: 'https://t.me/Apisimpacientes',
      message: 'Only GET requests are allowed'
    }), {
      status: 400,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
    })
  }
  
  const spotifyUrl = url.searchParams.get('url')
  
  if (!spotifyUrl || spotifyUrl.trim() === '') {
    return new Response(JSON.stringify({
      status_code: 400,
      developer: 'El Impaciente',
      telegram_channel: 'https://t.me/Apisimpacientes',
      message: 'The url parameter is required'
    }), {
      status: 400,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
    })
  }
  
  try {
    const trackId = extractTrackId(spotifyUrl)
    const token = await getToken(DEFAULT_SP_DC)
    const lyricsData = await getLyrics(trackId, token)
    
    if (!lyricsData || !lyricsData.lyrics || !lyricsData.lyrics.lines) {
      return new Response(JSON.stringify({
        status_code: 400,
        developer: 'El Impaciente',
        telegram_channel: 'https://t.me/Apisimpacientes',
        message: 'No lyrics available for this track'
      }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
      })
    }
    
    const lyrics = lyricsData.lyrics.lines.map(line => line.words).join('\n')
    
    return new Response(JSON.stringify({
      status_code: 200,
      developer: 'El Impaciente',
      telegram_channel: 'https://t.me/Apisimpacientes',
      response: lyrics
    }), {
      status: 200,
      headers: { 
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=3600',
        'Access-Control-Allow-Origin': '*'
      }
    })
    
  } catch (error) {
    return new Response(JSON.stringify({
      status_code: 400,
      developer: 'El Impaciente',
      telegram_channel: 'https://t.me/Apisimpacientes',
      message: error.message || 'Error processing request'
    }), {
      status: 400,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
    })
  }
}

function extractTrackId(input) {
  if (/^[a-zA-Z0-9]{22}$/.test(input)) return input
  
  const match = input.match(/https?:\/\/open\.spotify\.com\/track\/([a-zA-Z0-9]{22})/)
  if (match) return match[1]
  
  throw new Error('Invalid Spotify track URL or ID')
}

async function getLatestSecretKeyVersion() {
  const response = await fetch(SECRET_KEY_URL)
  const secretsData = await response.json()
  
  const versions = Object.keys(secretsData)
  const latestVersion = versions[versions.length - 1]
  const originalSecret = secretsData[latestVersion]
  
  const transformed = originalSecret.map((char, i) => char ^ ((i % 33) + 9))
  const secret = String.fromCharCode(...transformed)
  
  return { secret, version: latestVersion }
}

function generateTOTP(serverTimeSeconds, secret) {
  const period = 30
  const digits = 6
  const counter = Math.floor(serverTimeSeconds / period)
  
  const counterBytes = new Uint8Array(8)
  for (let i = 7; i >= 0; i--) {
    counterBytes[i] = counter & 0xff
    counter >> 8
  }
  
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  ).then(key => 
    crypto.subtle.sign('HMAC', key, counterBytes)
  ).then(signature => {
    const hmac = new Uint8Array(signature)
    const offset = hmac[hmac.length - 1] & 0x0f
    const binary = ((hmac[offset] & 0x7f) << 24) |
                   ((hmac[offset + 1] & 0xff) << 16) |
                   ((hmac[offset + 2] & 0xff) << 8) |
                   (hmac[offset + 3] & 0xff)
    const code = binary % Math.pow(10, digits)
    return code.toString().padStart(digits, '0')
  })
}

async function getServerTimeParams() {
  const response = await fetch(SERVER_TIME_URL)
  const data = await response.json()
  const serverTimeSeconds = data.serverTime
  
  const { secret, version } = await getLatestSecretKeyVersion()
  const totp = await generateTOTP(serverTimeSeconds, secret)
  
  return {
    reason: 'transport',
    productType: 'web-player',
    totp: totp,
    totpVer: version,
    ts: Math.floor(Date.now() / 1000).toString()
  }
}

async function getToken(sp_dc) {
  const params = await getServerTimeParams()
  const queryString = new URLSearchParams(params).toString()
  
  const response = await fetch(`${TOKEN_URL}?${queryString}`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Cookie': `sp_dc=${sp_dc}`
    }
  })
  
  const tokenData = await response.json()
  
  if (tokenData.isAnonymous) {
    throw new Error('Invalid SP_DC token')
  }
  
  return tokenData.accessToken
}

async function getLyrics(trackId, token) {
  const response = await fetch(`${LYRICS_URL}${trackId}?format=json&market=from_token`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36',
      'App-platform': 'WebPlayer',
      'Authorization': `Bearer ${token}`
    }
  })
  
  if (!response.ok) {
    throw new Error('Failed to fetch lyrics')
  }
  
  return response.json()
}