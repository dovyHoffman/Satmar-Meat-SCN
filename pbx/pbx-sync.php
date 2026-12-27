<?php
// Satmar Meats: office phone menu helper (FreePBX). Runs every minute from /etc/cron.d/satmar-pbx as user asterisk.
// It asks the website if a menu recording was marked "Office phone". If yes, it downloads the mp3, converts it to
// phone format and replaces the audio of that System Recording. The old audio is kept in backup/. No secrets here:
// the key is in /var/lib/asterisk/satmar/token (readable by asterisk only).
$dir = '/var/lib/asterisk/satmar';
$fn = 'https://znszotxuhkxgbszhyqcp.supabase.co/functions/v1/eleven-tts';
$test = in_array('--test', $argv);
$tok = trim((string)@file_get_contents("$dir/token"));
if ($tok === '') { fwrite(STDERR, "No key in $dir/token\n"); exit(1); }
$lock = fopen("$dir/lock", 'c'); if (!flock($lock, LOCK_EX | LOCK_NB)) exit(0);

function call($b) {
  global $fn, $tok;
  $c = curl_init($fn);
  curl_setopt_array($c, array(CURLOPT_POST => 1, CURLOPT_POSTFIELDS => json_encode($b), CURLOPT_RETURNTRANSFER => 1, CURLOPT_TIMEOUT => 40,
    CURLOPT_HTTPHEADER => array('content-type: application/json', 'x-pbx-token: ' . $tok)));
  $r = curl_exec($c); $code = curl_getinfo($c, CURLINFO_HTTP_CODE); $err = curl_error($c); curl_close($c);
  if ($r === false) throw new Exception("Cannot reach the website: $err");
  $j = json_decode($r, true);
  if ($code != 200) throw new Exception("Website answered $code: " . (isset($j['error']) ? $j['error'] : substr($r, 0, 200)));
  return $j;
}
function lg($m) { global $dir; @file_put_contents("$dir/log.txt", date('Y-m-d H:i:s') . " $m\n", FILE_APPEND); }
function sh($cmd) { exec($cmd . ' 2>&1', $o, $rc); return $rc === 0; }
function have($b) { return trim((string)shell_exec("command -v $b 2>/dev/null")) !== ''; }

// mp3 -> 8 kHz mono 16-bit wav. First FreePBX's own converter (the same one the Recordings page uses), then common tools.
function okWav($f) {
  if (!is_file($f) || filesize($f) < 2000) return false;
  $h = file_get_contents($f, false, null, 0, 36); if (substr($h, 0, 4) !== 'RIFF' || substr($h, 8, 4) !== 'WAVE') return false;
  $u = unpack('vfmt/vch/Vrate', substr($h, 20, 8)); return $u['ch'] == 1 && $u['rate'] == 8000;
}
function convert($in, $out) {
  $tmp = "$out.raw.wav"; @unlink($out);
  if (have('ffmpeg')) sh('ffmpeg -y -loglevel error -i ' . escapeshellarg($in) . ' -ar 8000 -ac 1 -acodec pcm_s16le ' . escapeshellarg($out));
  if (!okWav($out) && have('mpg123') && have('sox')) { sh('mpg123 -q -w ' . escapeshellarg($tmp) . ' ' . escapeshellarg($in)); sh('sox ' . escapeshellarg($tmp) . ' -r 8000 -c 1 -b 16 ' . escapeshellarg($out)); }
  if (!okWav($out) && have('sox')) sh('sox ' . escapeshellarg($in) . ' -r 8000 -c 1 -b 16 ' . escapeshellarg($out));
  @unlink($tmp);
  if (!okWav($out)) throw new Exception('Could not convert the mp3 to phone format (8 kHz)');
}
// Database login from /etc/freepbx.conf (read as text; the FreePBX framework itself is not loaded).
function db() {
  static $pdo = null; if ($pdo) return $pdo;
  $c = (string)@file_get_contents('/etc/freepbx.conf'); $v = array();
  foreach (array('AMPDBUSER', 'AMPDBPASS', 'AMPDBHOST', 'AMPDBNAME') as $k)
    $v[$k] = preg_match('/\[[\'"]' . $k . '[\'"]\]\s*=\s*[\'"]([^\'"]*)[\'"]/', $c, $m) ? $m[1] : '';
  if ($v['AMPDBUSER'] === '') throw new Exception('Cannot read the database login in /etc/freepbx.conf');
  $pdo = new PDO('mysql:host=' . ($v['AMPDBHOST'] ?: 'localhost') . ';dbname=' . ($v['AMPDBNAME'] ?: 'asterisk') . ';charset=utf8', $v['AMPDBUSER'], $v['AMPDBPASS'], array(PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION));
  return $pdo;
}
// System Recording display name -> sound file base, e.g. custom/260420-500-meals-1-1
function recFile($name) {
  $st = db()->prepare('SELECT filename FROM recordings WHERE displayname = ?');
  $st->execute(array($name)); $f = $st->fetchColumn();
  if (!$f) throw new Exception("Recording \"$name\" not found on the phone system");
  if (strpos($f, '&') !== false) throw new Exception("Recording \"$name\" has more than one file; not changed");
  return preg_replace('/\.[a-z0-9]+$/i', '', $f);
}
function place($wav, $base) {
  global $dir;
  $snd = '/var/lib/asterisk/sounds'; $langs = array();
  foreach (glob("$snd/*/" . $base . '.*') ?: array() as $f) $langs[basename(dirname(dirname($f)))] = 1;
  if (!$langs) $langs['en'] = 1;
  $bk = "$dir/backup/" . date('Ymd-His');
  foreach (array_keys($langs) as $l) {
    $d = dirname("$snd/$l/$base"); if (!is_dir($d)) @mkdir($d, 0775, true);
    foreach (glob("$snd/$l/$base.*") ?: array() as $old) { @mkdir("$bk/$l", 0775, true); rename($old, "$bk/$l/" . basename($old)); }
    if (!copy($wav, "$snd/$l/$base.wav")) throw new Exception("Could not write $snd/$l/$base.wav");
    @chmod("$snd/$l/$base.wav", 0664);
  }
}

try {
  $r = call(array('pbx' => 'next'));
  if ($test) {
    echo "Website: OK\n";
    echo 'Converters: ' . implode(' ', array_filter(array('ffmpeg', 'mpg123', 'sox'), 'have')) . "\n";
    foreach ((array)$r['targets'] as $menu => $names) foreach ($names as $n) {
      try { $b = recFile($n); echo "$menu -> $n -> " . $b . ' (' . count(glob("/var/lib/asterisk/sounds/*/$b.*") ?: array()) . " file)\n"; }
      catch (Exception $e) { echo "$menu -> $n -> ERROR " . $e->getMessage() . "\n"; }
    }
    echo 'Waiting uploads: ' . count((array)$r['jobs']) . "\n";
    exit(0);
  }
  foreach ((array)$r['jobs'] as $job) {
    $menu = $job['menu']; $mp3 = "$dir/$menu.mp3"; $wav = "$dir/$menu.wav";
    try {
      if (!empty($job['copy'])) {
        // take the audio the first recording plays now (its .wav, else any format sox reads) and use it under the fixed name
        $src = recFile($job['targets'][0]); $from = '';
        foreach (array('wav', 'WAV', 'sln', 'ulaw', 'gsm', 'g722') as $e) { $g = glob('/var/lib/asterisk/sounds/*/' . $src . '.' . $e); if ($g) { $from = $g[0]; break; } }
        if ($from === '') throw new Exception("No audio file found for $src");
        if (substr($from, -4) === '.wav') { if (!copy($from, $wav)) throw new Exception('Could not copy ' . $from); }
        else sh('sox ' . escapeshellarg($from) . ' -r 8000 -c 1 -b 16 ' . escapeshellarg($wav));
        if (!is_file($wav) || filesize($wav) < 2000) throw new Exception('Could not copy the old audio');
      } else {
      $c = curl_init($job['url']); $fh = fopen($mp3, 'w');
        curl_setopt_array($c, array(CURLOPT_FILE => $fh, CURLOPT_TIMEOUT => 120, CURLOPT_FOLLOWLOCATION => 1));
        $ok = curl_exec($c); $code = curl_getinfo($c, CURLINFO_HTTP_CODE); curl_close($c); fclose($fh);
        if (!$ok || $code != 200 || filesize($mp3) < 2000) throw new Exception("Could not download the recording ($code)");
        convert($mp3, $wav);
      }
      if (!empty($job['file'])) {
        // fixed file name every week (custom/supperMenu ...): write it, then point the recordings to it.
        // If a recording pointed somewhere else, the phone system needs "Apply Config" once (the red button is turned on).
        $base = 'custom/' . preg_replace('/[^A-Za-z0-9_-]/', '', $job['file']);
        place($wav, $base); $moved = array();
        foreach ($job['targets'] as $n) if (recFile($n) !== $base) {
          $u = db()->prepare('UPDATE recordings SET filename = ? WHERE displayname = ?'); $u->execute(array($base, $n)); $moved[] = $n;
        }
        if ($moved) { db()->exec("UPDATE admin SET value = 'true' WHERE variable = 'need_reload'"); lg('pointed to ' . $base . ': ' . implode(', ', $moved) . ' (Apply Config needed)'); }
      } else {
        $bases = array(); foreach ($job['targets'] as $n) $bases[recFile($n)] = 1;   // both Raw recordings use the same file: replace it once
        foreach (array_keys($bases) as $b) place($wav, $b);
      }
      call(array('pbx' => 'done', 'menu' => $menu, 'req' => $job['req'], 'ok' => true));
      lg("$menu OK -> " . implode(', ', $job['targets']));
    } catch (Exception $e) {
      lg("$menu ERROR " . $e->getMessage());
      try { call(array('pbx' => 'done', 'menu' => $menu, 'req' => $job['req'], 'ok' => false, 'error' => $e->getMessage())); } catch (Exception $e2) {}
    }
    @unlink($mp3); @unlink($wav);
  }
  // keep backups 60 days
  foreach (glob("$dir/backup/*", GLOB_ONLYDIR) ?: array() as $b) if (filemtime($b) < time() - 60 * 86400) sh('rm -rf ' . escapeshellarg($b));
} catch (Exception $e) { if ($test) { echo 'ERROR ' . $e->getMessage() . "\n"; exit(1); } lg('ERROR ' . $e->getMessage()); }
