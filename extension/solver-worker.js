import init,{Solver} from './solver/atlas_solver.js';
const ready=init();
self.onmessage=async({data})=>{
  let solver;
  try{
    await ready;solver=new Solver(JSON.stringify(data.input));
    const memory=solver.memory();
    // Say how big the tree really is: a flop with wide ranges can need gigabytes, which no Settings change fixes.
    if(memory>256*1024*1024){const mb=memory/1048576;throw new Error(`This tree needs about ${mb>=1024?(mb/1024).toFixed(1)+' GB':Math.ceil(mb)+' MB'}, over the 256 MB limit.`);}
    solver.allocate();const started=performance.now(),target=data.input.pot*.005;
    let gap=solver.gap(),iterations=0;
    for(;iterations<500&&gap>target;){
      solver.step(iterations++);
      if(iterations%10===0){gap=solver.gap();if(performance.now()-started>18000)break;}
    }
    gap=solver.gap();
    const choices=JSON.parse(solver.finish());
    // Every hand's strategy and both ranges at this decision, for the Model tray's grid.
    let grid=null;try{grid=JSON.parse(solver.grid());}catch{}
    self.postMessage({ok:true,result:{choices,grid,gap:gap/100,gapPercent:gap/data.input.pot*100,converged:gap<=target,iterations,memory,elapsedMs:performance.now()-started,engine:'postflop-solver@9d1509f',input:data.input}});
  }catch(error){
    // No reach where you stand: the solver also says which steps of the line to hold for another try.
    const message=String(error.message||error);let locks=null;
    if(/zero reach/.test(message))try{locks=JSON.parse(solver.locks());}catch{}
    self.postMessage({ok:false,error:message,locks});
  }
  finally{solver?.free();}
};
