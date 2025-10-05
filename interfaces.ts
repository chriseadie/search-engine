
export interface Engine {
    addDocumentWithId(id:string,data:string):void;
    addDocument(data:string):void
    search(query:string):Array<SearchResponse>;
}

export type SearchResponse = {
    id:string,
    text:string,
    score:number
}
