let version = 3.1;
let canvas;
let cam;

let prld = false;

const MENU = 'menu';
const GAME = 'game';
const ENDSCREEN = 'endscreen';

let canvasState = MENU;

// What each control is on the keyboard, as KeyboardEvent.code. Settings > Controls changes them.
const DEFAULT_KEYS = { left: 'KeyA', right: 'KeyD', halfLeft: 'KeyQ', halfRight: 'KeyE', duck: 'ShiftLeft', lookUp: 'KeyW', lookDown: 'KeyS', pause: 'Space' };

const default_options = {
  app_version: version,
  song_Name: 'Lone_Digger',
  song_Difficulty: '',
  song_View: 'all', // 'all', 'liked', 'beatsaver' or 'album:<name>'
  song_Sort: 'title', // a SONG_SORTS name
  song_Filter: 'all', // 'all', 'unplayed' or a difficulty
  song_Preview: {mode:'toggle',value:true},
  song_Volume: {mode:'slider',value:20,min:0,max:100,},
  slice_Volume: {mode:'slider',value:10,min:0,max:100,},
  bluetooth: {mode:'toggle',value:false},
  song_Timing: {mode:'slider',value:0,min:-500,max:500,}, // ms, + when the sound is late
  modifiers: {mode:'list',value:[]}, // names from CONFIG.scoreMultipliers
  light_Show: {mode:'toggle',value:true},
  score_Popups: {mode:'toggle',value:true},
  cut_Effects: {mode:'toggle',value:true},
  vibration: {mode:'toggle',value:true},
  show_Fps: {mode:'toggle',value:false},
  camera_Distance: {mode:'slider',value:50,min:0,max:100,},
  stage: {mode:'select',value:'auto'},
  background_Dim: {mode:'slider',value:0,min:0,max:90,}, // % darker
  battery_Saver: {mode:'toggle',value:false},
  hud_Score: {mode:'toggle',value:true},
  hud_Combo: {mode:'toggle',value:true},
  hud_Timeline: {mode:'toggle',value:true},
  hud_Accuracy: {mode:'toggle',value:false},
  joystick_Right: {mode:'toggle',value:false},
  joystick_Size: {mode:'slider',value:100,min:70,max:150,}, // %
  move_Speed: {mode:'slider',value:100,min:50,max:200,}, // % of CONFIG.joystickSpeed
  keys: { ...DEFAULT_KEYS },
}

let options;


let songs;
let songFiles;
let song_infoDat;
let song_audio;

let loading = false;
let loaded = false;
let filesLoaded;
let maxFilesLoaded;

let strt = false;
let paused = false;
let tiltRotation = 0;

let difficulties;
let selected_difficulty;
let selected_Song;
let downloadingSong = false;
let beatmap;
// The selected song's Info.dat and difficulty, read into one shape whatever their version (mapformat.js).
let songInfo;
let mapData;

// World units per metre: a lane is 0.6 m and 60 units wide.
const UNITS_PER_METRE = CONFIG.unitsPerMetre;
// World units per second, from the map's NJS (level.js generateNotes).
let noteSpeed = 2000;
// How far before the beat line notes appear: far down the track, where walls appear too (obstacle.js isVisible).
let noteAhead = CONFIG.noteAhead;
// z where a note sits exactly on its beat (the beat line), and how far before and after it a cut counts.
// The camera sits cameraDistance() behind it (script.js). The window is set in seconds, so it is the same at any note speed.
const BEAT_Z = CONFIG.beatZ;
const HIT_EARLY_SECONDS = CONFIG.hitEarlySeconds;
const HIT_LATE_SECONDS = CONFIG.hitLateSeconds;
let HIT_EARLY = 260;
let HIT_LATE = 300;
let songError = '';
let firstActive = 0;
let songDuration;

let fpsCounter;

let loggedIn = false;

let loginProviders = [];
let customSong = false;
let scoreSubmitted = false;
let leaderboardKey = null;
let leaderboardEntries = [];
let leaderboardMe = null; // the player's own { rank, score } on it

let beats;
let obstacles;

let bpm;
let sp = false;
let combo = 0;
let score = 0;
let rawScore = 0; // before the modifiers' multiplier
let rawMax = 0; // what rawScore would be if every note so far had been cut perfectly
// The modifiers this run started with, and CONFIG as they change it.
let runModifiers = [];
let runConfig = CONFIG;
let hit;
let noteCount;
let judged = 0; // notes cut or missed so far
let runEvents = [];
let swings = []; // cuts whose follow-through is still being measured, see updateSwings
let runTicket = null; // a promise of the server's signed start-of-run ticket, needed to save a score
let comboMulti = 0;
let energy = 0; // 0 to 100, see nextEnergy in scoring.js
let runFailed = false;
let saveStatus = ''; // what became of the score, for the results screen

let intro;
let intro_time;
