let version = 3.1;
let canvas;
let cam;

let prld = false;

const MENU = 'menu';
const GAME = 'game';
const ENDSCREEN = 'endscreen';

let canvasState = MENU;

const default_options = {
  app_version: version,
  song_Name: 'Lone_Digger',
  song_Difficulty: '',
  song_Volume: {mode:'slider',value:20,min:0,max:100,},
  slice_Volume: {mode:'slider',value:10,min:0,max:100,},
  camera_Distance: {mode:'slider',value:50,min:0,max:100,},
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

let indexs = [-90, -30, 30, 90];
let layers = [55, 5, -45];

// World units per second. Used to come from song length, which made short songs unplayably fast.
const noteSpeed = 2000;
// z where a note sits exactly on its beat (the beat line), and how far before and after it a cut counts.
// The camera sits cameraDistance() behind it (script.js).
const BEAT_Z = 600;
const HIT_EARLY = 150;
const HIT_LATE = 220;
let songError = '';
let firstActive = 0;
let songDuration;

let fpsCounter;

let loggedIn = false;

let loginURL = '/login';
let customSong = false;
let scoreSubmitted = false;
let leaderboardKey = null;
let leaderboardEntries = [];

let beats;
let obstacles;

let bpm;
let hitboxOffset = 20;
let sp = false;
let combo = 0;
let score = 0;
let hit;
let noteCount;
let comboMulti = 0;

let intro;
let intro_time;
