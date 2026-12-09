const test = require("node:test")
const assert = require("node:assert")
const {execFile} = require("node:child_process")
const crypto = require("node:crypto")
const fs = require("node:fs")
const http = require("node:http")
const os = require("node:os")
const path = require("node:path")
const {promisify} = require("node:util")

// package.json overrides tar to 8.x for a security fix, outside the range
// electron-builder's tree declares. tar 8 dropped the writable stream that
// tar.extract() used to return, which is what node-gyp 12 piped a header
// download into, so node-gyp is overridden too, to a release that uses the
// tar 8 API. Nothing else exercises that pair: the app has no native modules,
// so a packaging run never downloads headers. This is a cold header install
// against a local server, so a change to either override that breaks the
// download-and-extract path fails here instead of in someone's native build.
test("node-gyp installs headers from a download with the overridden tar", {
    // On Windows the install also fetches node.lib per architecture.
    skip: process.platform === "win32",
}, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "memo-gyp-"))
    t.after(() => fs.rmSync(dir, {recursive: true, force: true}))

    // The tar node-gyp itself resolves, which is the one under test.
    const gypRequire = require("node:module").createRequire(require.resolve("node-gyp/package.json"))
    const tar = gypRequire("tar")
    const version = "99.0.0"
    const header = path.join(dir, "src", `node-v${version}`, "include", "node", "node.h")
    fs.mkdirSync(path.dirname(header), {recursive: true})
    fs.writeFileSync(header, "// header\n")
    const tarball = path.join(dir, "headers.tar.gz")
    await tar.create({file: tarball, gzip: true, cwd: path.join(dir, "src")}, [`node-v${version}`])
    const body = fs.readFileSync(tarball)
    const sum = crypto.createHash("sha256").update(body).digest("hex")

    const server = http.createServer((req, res) => {
        const name = path.posix.basename(req.url)
        if (name === "SHASUMS256.txt") {
            res.end(`${sum}  node-v${version}-headers.tar.gz\n`)
        } else if (name.endsWith("-headers.tar.gz")) {
            res.end(body)
        } else {
            res.writeHead(404).end()
        }
    })
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve))
    t.after(() => server.close())

    // No proxy settings, so the loopback server is reached directly, and no
    // npm_* settings: node-gyp reads npm_config_* and npm_package_config_*
    // from the environment over its arguments, so an inherited tarball or
    // dist-url would take the install off the download under test.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/proxy|^npm_/i.test(key)))
    const devdir = path.join(dir, "devdir")
    await promisify(execFile)(process.execPath, [
        gypRequire.resolve("node-gyp/bin/node-gyp.js"),
        "install",
        `--target=${version}`,
        `--dist-url=http://127.0.0.1:${server.address().port}`,
        `--devdir=${devdir}`,
    ], {env})

    assert.ok(fs.existsSync(path.join(devdir, version, "include", "node", "node.h")))
})
