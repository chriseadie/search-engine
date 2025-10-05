
import fs from 'node:fs/promises';
import stream from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import readLine from 'node:readline';
import { timeStamp } from "node:console";

class ShardManager {

    private readonly shardCount: number;
    private readonly directory: string;
    constructor(shardCount: number, dir: string) {
        this.shardCount = shardCount;
        this.directory = dir;
    }

    public async initialize() {
        try {
            await fs.mkdir(this.directory, { recursive: true });
            for (let i = 0; i < this.shardCount; i++) {
                const shardPath = this.getShardPath(i);
                try {
                    await fs.access(shardPath);
                } catch (err) {
                    await fs.writeFile(shardPath, '');
                }
            }
        } catch (err: any) {
            console.error("Unable to initalize shards", err);
        }
    }

    public async insert(key: string, data: any): Promise<boolean> {
        const shardIndex = this.getShardIndex(key);
        const shardPath = this.getShardPath(shardIndex);

        try {
            const record = { key, data, timeStamp: new Date().toISOString() };
            const line = JSON.stringify(record) + '\n';
            await fs.appendFile(shardPath, line);
            console.log(`Successfull insert of "${key}" in to shard ${shardIndex}`)
            return true;
        } catch (err) {
            console.error("Unable to write data to shard", err);
            return false;
        }
    }

    async insertBatch(records:Array<{key:string,data:any}>) {
        const shardBuffers = new Map();

        // Group records by shard
        for (const { key, data } of records) {
            const shardIndex = this.getShardIndex(key);
            if (!shardBuffers.has(shardIndex)) {
                shardBuffers.set(shardIndex, []);
            }
            const record = { key, data, timestamp: new Date().toISOString() };
            shardBuffers.get(shardIndex).push(JSON.stringify(record));
        }

        // Write to each shard once
        const promises = [];
        for (const [shardIndex, lines] of shardBuffers.entries()) {
            const shardPath = this.getShardPath(shardIndex);
            const content = lines.join('\n') + '\n';
            promises.push(fs.appendFile(shardPath, content));
        }

        await Promise.all(promises);
        console.log(`Batch inserted ${records.length} records`);
    }



    public find(key: string): Promise<any> {
        const shardIndex = this.getShardIndex(key);
        const shardPath = this.getShardPath(shardIndex);
        return new Promise((resolve, reject) => {
            try {
                const fileStream = stream.createReadStream(shardPath, { encoding: 'utf8' });
                const rl = readLine.createInterface({
                    input: fileStream,
                    crlfDelay: Infinity
                });

                let found = false;

                rl.on("line", (line) => {
                    if (found || !line.trim()) return;

                    try {
                        const record = JSON.parse(line);
                        if (record.key === key) {
                            found = true;
                            rl.close();
                            fileStream.destroy();
                            console.log(`Found key "${key}" in shard ${shardIndex}`);
                            resolve(record);
                        }
                    } catch (err) {
                        console.error('Error parsing line:', err);
                    }
                })

                rl.on('close', () => {
                    if (!found) {
                        console.log(`Key "${key}" not found in shard ${shardIndex}`);
                        resolve(null);
                    }
                });

                rl.on('error', reject);

            } catch (err: any) {
                reject(err)
            }
        })
    }


    async findAll(filter = null) {
        const results = [];
        for await (const record of this.findAllStream(filter)) {
            results.push(record);
        }
        return results;
    }

    public async getStats() {
        const stats = [];

        for (let i = 0; i < this.shardCount; i++) {
            const shardPath = this.getShardPath(i);
            let count = 0;

            try {
                const fileStream = stream.createReadStream(shardPath, { encoding: 'utf8' });
                const rl = readLine.createInterface({
                    input: fileStream,
                    crlfDelay: Infinity
                });

                for await (const line of rl) {
                    if (line.trim()) count++;
                }

                const fileStats = await fs.stat(shardPath);
                stats.push({
                    shard: i,
                    recordCount: count,
                    sizeBytes: fileStats.size,
                    sizeMB: (fileStats.size / 1024 / 1024).toFixed(2),
                    path: shardPath
                });
            } catch (err: any) {
                stats.push({ shard: i, recordCount: 0, error: err.message });
            }
        }

        return stats;
    }

    private async *findAllStream(filter: any = null) {
        for (let i = 0; i < this.shardCount; i++) {
            const shardPath = this.getShardPath(i);

            try {
                const fileStream = stream.createReadStream(shardPath, { encoding: 'utf8' });
                const rl = readLine.createInterface({
                    input: fileStream,
                    crlfDelay: Infinity
                });

                for await (const line of rl) {
                    if (!line.trim()) continue;

                    try {
                        const record = JSON.parse(line);
                        if (!filter || filter(record)) {
                            yield record;
                        }
                    } catch (err) {
                        console.error(`Error parsing line in shard ${i}:`, err);
                    }
                }
            } catch (err) {
                console.error(`Error reading shard ${i}:`, err);
            }
        }
    }

    private getShardIndex(key: string) {
        const hash = crypto.createHash("md5").update(String(key)).digest("hex");
        const hashInt = parseInt(hash.substring(0, 8), 16);
        return hashInt % this.shardCount;
    }

    private getShardPath(shardIndex: number) {
        return path.join(this.directory, `shard_${shardIndex}.json`);
    }
}

export default new ShardManager(4, "data");