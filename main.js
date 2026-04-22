import { default as seagulls } from './gulls.js'

const WORKGROUP_SIZE = 64,
      NUM_AGENTS = 256,
      DISPATCH_COUNT = [NUM_AGENTS/WORKGROUP_SIZE,1,1],
      GRID_SIZE = 2,
      STARTING_AREA = .3

const W = Math.round( window.innerWidth  / GRID_SIZE ),
      H = Math.round( window.innerHeight / GRID_SIZE )

const render_shader = seagulls.constants.vertex + `
@group(0) @binding(0) var<storage> pheromones: array<f32>;
@group(0) @binding(1) var<storage> render: array<f32>;

@fragment 
fn fs( @builtin(position) pos : vec4f ) -> @location(0) vec4f {
  let grid_pos = floor( pos.xy / ${GRID_SIZE}.);
  
  let pidx = grid_pos.y  * ${W}. + grid_pos.x;
  let p = pheromones[ u32(pidx) ];
  let v = render[ u32(pidx) ];

  let out = select( vec3(p) , vec3(1.,0.,0.), v == 1. );
  
  return vec4f( out, 1. );
}`

const compute_shader =`
struct Vant {
  pos: vec2f,
  dir: f32,
  flag: f32,
  birthDir: f32,
  shy: f32,
  pad0: f32,
  pad1: f32
}

@group(0) @binding(0) var<storage, read_write> vants: array<Vant>;
@group(0) @binding(1) var<storage, read_write> pheremones: array<f32>;
@group(0) @binding(2) var<storage, read_write> render: array<f32>;
@group(0) @binding(3) var<storage, read_write> positions: array<vec2f>;
@group(0) @binding(4) var<storage, read_write> directionHistory: array<vec4f>;

fn pheromoneIndex( vant_pos: vec2f ) -> u32 {
  let width = ${W}.;
  return u32( abs( vant_pos.y % ${H}. ) * width + vant_pos.x );
}

// convert neighbor to a number between 1 and 9 representing the 3x3 grid around the vant
fn neighborSlot( offset: vec2f ) -> u32 {
  return u32( (offset.y + 1.) * 3. + (offset.x + 1.) + 1. );
}

fn cellIsOccupied( pos: vec2f, selfIndex: u32 ) -> bool {
  for( var i = 0u; i < ${NUM_AGENTS}u; i++ ) {
    if( i == selfIndex ) {
      continue;
    }

    let otherPos = positions[ i ];
    if( otherPos.x == pos.x && otherPos.y == pos.y ) {
      return true;
    }
  }

  return false;
}

fn respawnPosition( vant: Vant, selfIndex: u32 ) -> vec2f {
  let boardSize = ${W * H}u;
  let width = ${W}u;
  let start = (pheromoneIndex( vant.pos ) + selfIndex * 97u + 17u) % boardSize;

  for( var step = 0u; step < boardSize; step++ ) {
    let candidateIndex = (start + step) % boardSize;
    let candidate = vec2f(
      f32(candidateIndex % width),
      f32(candidateIndex / width)
    );

    if( !cellIsOccupied( candidate, selfIndex ) ) {
      return candidate;
    }
  }

  return positions[ selfIndex ];
}

// get a (kinda) random neighbor position from the 3x3 grid around the vant
fn randomNeighborPosition( vant: Vant, selfIndex: u32 ) -> u32 {
  var neighbors: array<u32, ${NUM_AGENTS}>;
  var neighborCount = 0u;

  // check each vant
  for( var i = 0u; i < ${NUM_AGENTS}u; i++ ) {
    // skip self
    if( i == selfIndex ) {
      continue;
    }

    // calculate offset from current vant to neighbor
    let offset = positions[ i ] - vant.pos;

    // if neighbor is within 1 unit in x and y direction, add to neighbors list
    let dx = i32( round( offset.x ) );
    let dy = i32( round( offset.y ) );
    if( dx == 0 && dy == 0 ) {
      return 5u;
    }
    if( abs(dx) <= 1 && abs(dy) <= 1 ) {
      neighbors[ neighborCount ] = neighborSlot( vec2f( f32(dx), f32(dy) ) );
      neighborCount += 1u;
    }
  }

  // if no neighbors were found, return 0
  if( neighborCount == 0u ) {
    return 0u;
  }

  let pixelIndex = pheromoneIndex( vant.pos );
  let randomIndex = (pixelIndex + selfIndex) % neighborCount;
  
  // return the neighbor slot for the randomly selected neighbor
  return neighbors[ randomIndex ];
}

// get direction away from a neighbor
fn directionAwayFromNeighbor( neighbor: u32 ) -> f32 {
  switch( neighbor ) {
    case 1u: { return 0.25; }  // top-left -> move right
    case 2u: { return 0.0; }   // top-middle -> move down
    case 3u: { return 0.75; }  // top-right -> move left
    case 4u: { return 0.25; }  // left -> move right
    case 6u: { return 0.75; }  // right -> move left
    case 7u: { return 0.25; }  // bottom-left -> move right
    case 8u: { return 0.5; }   // bottom-middle -> move up
    case 9u: { return 0.75; }  // bottom-right -> move left
    default: { return 0.0; }
  }
}

// get direction toward a neighbor
fn directionTowardNeighbor( neighbor: u32 ) -> f32 {
  switch( neighbor ) {
    case 1u: { return 0.75; }  // top-left
    case 2u: { return 0.5; }   // top-middle
    case 3u: { return 0.25; }  // top-right
    case 4u: { return 0.75; }  // left
    case 6u: { return 0.25; }  // right
    case 7u: { return 0.75; }  // bottom-left
    case 8u: { return 0.0; }   // bottom-middle
    case 9u: { return 0.25; }  // bottom-right
    default: { return 0.0; }
  }
}

fn repeatedDirection( selfIndex: u32 ) -> u32 {
  let history = directionHistory[ selfIndex ];
  if( history.w >= 3. && history.x == history.y && history.y == history.z ) {
    return 1u;
  }

  return 0u;
}

@compute
@workgroup_size(${WORKGROUP_SIZE},1,1)

fn cs(@builtin(global_invocation_id) cell:vec3u)  {
  let pi2   = ${Math.PI*2}; 
  var vant:Vant  = vants[ cell.x ];
  let neighbor  = randomNeighborPosition( vant, cell.x );

  if( neighbor == 5u ) {
    vant.pos = respawnPosition( vant, cell.x );
    vants[ cell.x ] = vant;
    positions[ cell.x ] = vant.pos;
    directionHistory[ cell.x ] = vec4f( vant.dir, vant.dir, vant.dir, 0. );
    render[ pheromoneIndex( vant.pos ) ] = 1.;
    return;
  }

  let pIndex    = pheromoneIndex( vant.pos );
  let pheromone = pheremones[ pIndex ];

  // if a neighbor is nearby, shy vants move away and non-shy vants move toward
  // but still flip the pheromone on the current tile
  if( neighbor != 0u ) {
    if( neighbor == 5u ) {
      if( vant.shy == 1. ) {
        vant.dir += 0.5;
      }
    }else{
      vant.dir = select(
        directionTowardNeighbor( neighbor ),
        directionAwayFromNeighbor( neighbor ),
        vant.shy == 1.
      );
    }
  }else{
    // otherwise, use the pheromone-based turning rule
    if( pheromone != 0. ) {
      if( vant.birthDir == 0.) {
        vant.dir += select(.25,-.25,vant.flag==0.); // turn 90 degrees counter-clockwise
      }
      else {
        vant.dir += select(-.25,.25,vant.flag==0.); // turn 90 degrees clockwise
      }
    }else{
      if ( vant.birthDir == 0.) {
        vant.dir += select(-.25,.25,vant.flag==0.); // turn 90 degrees clockwise
      }
      else {
        vant.dir += select(.25,-.25,vant.flag==0.); // turn 90 degrees counter-clockwise
      }
    }
  }

  if( repeatedDirection( cell.x ) == 1u ) {
    vant.dir += select(.25, -.25, vant.birthDir == 0.);
  }

  if( pheromone != 0. ) {
    pheremones[ pIndex ] = 0.;  // clear the current pheromone
  }else{
    pheremones[ pIndex ] = 1.;  // set a new pheromone
  }

  // calculate direction based on vant heading
  let dir = vec2f( sin( vant.dir * pi2 ), cos( vant.dir * pi2 ) );
  
  vant.pos = round( vant.pos + dir ); 

  let history = directionHistory[ cell.x ];
  directionHistory[ cell.x ] = vec4f( history.y, history.z, vant.dir, min( history.w + 1., 3. ) );
  vants[ cell.x ] = vant;
  positions[ cell.x ] = vant.pos;
  render[ pIndex ] = 1.;
}`
 
const NUM_PROPERTIES = 8 // x, y, dir, flag, birthDir, shy, pad0, pad1
const POSITION_PROPERTIES = 2
const DIRECTION_HISTORY_PROPERTIES = 4
const pheromones   = new Float32Array( W*H ) // hold pheromone data
const vants_render = new Float32Array( W*H ) // hold info to help draw vants
const vants        = new Float32Array( NUM_AGENTS * NUM_PROPERTIES ) // hold vant info
const positions    = new Float32Array( NUM_AGENTS * POSITION_PROPERTIES ) // hold each vant position
const direction_history = new Float32Array( NUM_AGENTS * DIRECTION_HISTORY_PROPERTIES ) // hold each vant's last three directions

const offset = .5 - STARTING_AREA / 2
for( let i = 0; i < NUM_AGENTS * NUM_PROPERTIES; i+= NUM_PROPERTIES ) {
  const vantIndex = i / NUM_PROPERTIES
  vants[ i ]   = Math.floor( (offset+Math.random()*STARTING_AREA) * W ) // x
  vants[ i+1 ] = Math.floor( (offset+Math.random()*STARTING_AREA) * H ) // y
  vants[ i+2 ] = 0 // direction 
  vants[ i+3 ] = Math.round( Math.random()  ) // vant behavior type 
  vants[ i+4 ] = Math.round( Math.random() ) // birth direction
  vants[ i+5 ] = Math.round( Math.random() ) // shy trait: 1 flees nearby vants, 0 moves toward them
  vants[ i+6 ] = 0 // padding
  vants[ i+7 ] = 0 // padding
  positions[ vantIndex * POSITION_PROPERTIES ] = vants[ i ]
  positions[ vantIndex * POSITION_PROPERTIES + 1 ] = vants[ i+1 ]
  direction_history[ vantIndex * DIRECTION_HISTORY_PROPERTIES ] = vants[ i+2 ]
  direction_history[ vantIndex * DIRECTION_HISTORY_PROPERTIES + 1 ] = vants[ i+2 ]
  direction_history[ vantIndex * DIRECTION_HISTORY_PROPERTIES + 2 ] = vants[ i+2 ]
  direction_history[ vantIndex * DIRECTION_HISTORY_PROPERTIES + 3 ] = 0 // number of valid recorded moves
}

const sg = await seagulls.init()
const pheromones_b = sg.buffer( pheromones )
const vants_b  = sg.buffer( vants )
const render_b = sg.buffer( vants_render )
const positions_b = sg.buffer( positions )
const direction_history_b = sg.buffer( direction_history )

const render = await sg.render({
  shader: render_shader,
  data:[
    pheromones_b,
    render_b
  ],
})

const compute = sg.compute({
  shader: compute_shader,
  data:[
    vants_b,
    pheromones_b,
    render_b,
    positions_b,
    direction_history_b
  ],
  onframe() { render_b.clear() },
  dispatchCount:DISPATCH_COUNT
})

sg.run( compute, render )
