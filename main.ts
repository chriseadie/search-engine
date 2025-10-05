import express from 'npm:express'
// import engine from "./engine.ts";
// import { uuidv4 } from "./modules.ts";
// import shardManager from './shard.manager.ts'
import {HybridSearchEngine} from './hybrid.engine.ts'

const engine = new HybridSearchEngine();
engine.initialize();


const app = express();

// Middleware
app.use(express.json());

//preload search engine with data
// engine.addDocument("The quick brown fox jumps over the lazy dog");
// engine.addDocument("The fast fox leaped over sleeping dogs");
// engine.addDocument("Search engines build inverted indexes with foxes");


app.post('/search',(req:any,res:any) => {
  const {data} = req.body;
  res.json(engine.search(data))
})

app.post("/api/add",(req:any,res:any) => {
  const docId = engine.addDocument(req.body.term);
  res.sendStatus(200).json({id:docId})
})


app.listen(3030,() => {
  console.log("Server started on port 3030")
})