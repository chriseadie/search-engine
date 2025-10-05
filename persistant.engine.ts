import fs from 'node:fs';
import path, { join } from 'node:path'
import { SearchEngine } from "./engine.ts";


export class PersistentSearchEngine extends SearchEngine {

    private readonly directory:string;
    constructor(directory:string = "index"){
        super()
        this.directory = directory;
    }

    public initialize() {
        if (!fs.existsSync(this.directory)) return;

        this.docs = JSON.parse(fs.readFileSync(path.join(this.directory,"documents.json"),{encoding:'utf8'}));
        this.indexData = JSON.parse(fs.readFileSync(path.join(this.directory,'index.json'),{encoding:'utf8'}));
        this.documentCount = JSON.parse(fs.readFileSync(path.join(this.directory,"meta.json"),{encoding:'utf8'})).docCount;

        // rebuild unique words
        this.uniqueChars = Object.keys(this.indexData);
    }

    public save(){
        if(!fs.existsSync(this.directory))
            fs.mkdirSync(this.directory);

        fs.writeFileSync(path.join(this.directory,"documents.json"), JSON.stringify(this.docs));
        fs.writeFileSync(path.join(this.directory,"index.json"), JSON.stringify(this.indexData));
        fs.writeFileSync(path.join(this.directory,"meta.json"), JSON.stringify(this.documentCount));
    }
    
}


export default new PersistentSearchEngine()