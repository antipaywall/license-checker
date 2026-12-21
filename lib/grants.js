'use strict';

const { createHash } = require('node:crypto');

// Full normalized texts from github.com/spdx/license-list-data/tree/v3.29.0/text.
// For short grants start at Permission / Redistribution, after checking the
// heading and attribution separately. Never use these hashes for --compare.
const templates = new Map([
    ['fe2a9817987f862eaced948f0468c7f51d2fedfc48c5c505b246a49a3870e9a5', 'MIT'],
    // Optional "(including the next paragraph)" in https://spdx.org/licenses/MIT.html
    ['ee462f14cec4cd1f8dbcf5d66b2fa5e9b17acf9ed2eb5947c439ed6dc6c43944', 'MIT'],
    ['6c0fe4001061a2cc11528179f3e52bd7d864efdbc714965aef4b7c61aecb4adc', 'MIT-0'],
    ['4829cc8e654be69dd1edcebedbda21758a239c230e38f532d6bf4b0adc1a0427', 'ISC'],
    ['1fc595850815e2afbaf6b3aa49edaa2fb51a99028bc3a78d0ebe834ead586914', '0BSD'],
    ['4f61a7bc7704d3ecdd43d1b61e887d81a5e0468581a08a1a3beac62e0156da13', 'BSD-2-Clause'],
    ['667a5ea561e27c5843aedc905ba64e45471dda8240aa1ca7a09e513363cba5ac', 'BSD-3-Clause'],
    ['045ab1dccad800c45bbfb7bb9572f63dc5df5246c9e4f7eef430e959a66aed25', 'BSD-4-Clause'],
    ['7b439f6e303503a99fa09f224579faf1db241ac57dfdb5d398be174782bda987', 'Apache-2.0'],
    ['5854b8d9e6d1e291db8d0c604a3d5edd1b80f73b3911ce4ea0fa717e4b5fc702', 'BlueOak-1.0.0'],
    ['96fbb908494d7c6a95797de1fa8cf1ebf4fd33a363f41d7f14c27a7b6caf57f2', 'CC0-1.0'],
    ['234ee10a021f863891a7eb995d867d9736bc54bdd34643b2b2241edef03ea307', 'MPL-2.0'],
    ['b134dab9c6364ada4223fbc0e2e546056d492732c0e00c55fa07ec6a276e845a', 'OFL-1.1'],
    ['4a803598af0853bbc8bac339576d45852cdc4614028528e21f15cc1a85994bda', 'Ubuntu-font-1.0'],
    ['2069c208cba553e43cd0b730df8a0c10bf1b1101b96f661e2f1307c73b9722e3', 'Unlicense'],

    // Complete published variants. The examples identify the source texts,
    // never a package allowlist. Even one additional term changes the digest.
    ['f1e516c5b1bc15daa8ab37d760a20ba551af88aa1913e715ff10e8a9059a02b6', 'BSD-2-Clause'], // json-schema-typed@8.0.2
    ['76f30e7b92392d0bd42b2f09f902f16f99d4819e567975908ee901df9c8f3779', 'MIT'], // minizlib@3.1.0
    ['5ac8200244c900de1d860a32362b14c2b8118f655ef1375076c6d4b6729ace13', 'MIT'], // cookie-es@1.2.3
    ['580b19ac86ae1d0f1bf6399537f8300da462dae5ac3754b0c932abf2dfdc5aef', 'BSD-2-Clause'], // css-select@6.0.0
    ['05096d6956fbbb887fa0e9f4e764cc8adbe8801af9062ad291315b75e36505a9', 'BSD-2-Clause'], // uri-js@4.4.1
    ['77604a5012fe4ab248663cf427747b150af82fc9b7f32aae87f0c81a53338230', 'BSD-3-Clause'], // @mapbox/node-pre-gyp@2.0.3
    ['014ad69acf87695a90753608ce56fc20aa5b3923b43a8803ca55a0f5584042f2', 'BSD-3-Clause'], // fast-uri@3.1.9
    ['9e907c1e65a61b05326a681b840581d7af1b4e383f374432eb2ee652b6f1856b', 'BSD-3-Clause'], // source-map-js@1.2.2
    ['0ff240a5365b70b7c3d49c8f1004b1c18e4f90e510182ef42be22934ff14526e', 'BSD-3-Clause'], // tough-cookie@6.1.0
    ['0ada6b38357d8f392c1ceacc3a501c49a261cb99603c2f434dd68a8f7be9842e', 'BlueOak-1.0.0'], // minimatch@11.0.6
    ['be155f2311947802f146e83cd50d727584e78d02190b537019b39f131fd75a7b', 'CC0-1.0'], // mdn-data@2.0.28
    ['008bd3ba675d4b9e14dfd1d66a23291beea46691a4bf8bf6c6741dce47151f5d', 'MPL-2.0'], // satori@0.63.2
    ['76f400a4c0f7aa31d065b0ca33b3171fb9d7473805b98b47ce8a54ba1041a952', 'Unlicense'], // fast-sha256@1.3.0
    ['51e4944418cabc2d279ae22fa5bddb1b6ea44bcb68778fdfd2116d92cfc6cf2b', 'BSD-3-Clause'], // Yahoo, this repo’s LICENSE
    ['6f463ab10e7556303cb1126f6055514e949a607cec9629ac875a7d02a40ee67a', 'OFL-1.1'], // SIL notice and FAQ link, @fontsource/albert-sans@5.3.1

    // Apache 2.0 also ships without the optional appendix, or with a filled
    // copyright field. Do not decide on two matching sentences alone.
    ['da0ea9556182ec66980dfd2227c15fc747633bf42350f9c155c3e5655d049663', 'Apache-2.0'], // typescript@6.0.3
    ['59d8f0ba87ad9a2f1a431123c8d16646e5b89ba53653e818f16d136d77263c99', 'Apache-2.0'], // xml-name-validator@5.0.0
    ['949d11e3f3315686a89653a614def46c0b0134e6c920a17de2e23915be05104e', 'Apache-2.0'], // @img/sharp-darwin-arm64@0.35.5
    ['8f05c4ba986d1d9915ced18736573a22f1bc6a82980d224afa1b3f3729ce77ee', 'Apache-2.0'], // expect-type@1.4.0
    ['a66ff0dee92bdcac07ca264d7ca65ae9554603f097c0265a8b8a5d108aea9858', 'Apache-2.0'], // detect-libc@2.1.2
    ['8756bbf1981813c5dbdbe42d6eb42f1b92c15a143d9b6597c8dbc546ceac7343', 'Apache-2.0'], // playwright-core@1.65.2
    ['0ffddef9e48f8a09aed5caf2d44f7ba1c1be2d9b8e0a6f693b1635b2d5566645', 'Apache-2.0'],
    ['958e28cd3f37c23ec02881fe20cb82d4151668349e1c7beb2daea4ce2640dcf0', 'Apache-2.0'],
    ['e8ba82e63ba908724aaee6043943c5a2629b9ebf1af581ea0eea19a713123685', 'MPL-2.0'],
]);

// This variant omits the notice clause but retains its introductory colon.
// Only recognize it when corroborated by an explicit MIT-0 declaration.
const noAttribution = '8a08afa3627bb2d4a4a91122b308e60ae60c11978e3f560598d569ae2a47475b'; // nodemailer@10.6.1

function fingerprint(text) {
    const normalized = text.replace(/['“”]/g, '"').replace(/\s+/g, ' ').trim()
        .replace(/ (?:\*|[1-4]\.) (?=Redistributions|Neither the|All advertising)/g, ' ');
    return createHash('sha256').update(normalized).digest('hex');
}

// Limit skipped text to attribution and expected headings. Unknown prose,
// especially between two complete grants, must stay visible for review.
function attribution(line, label, repeated) {
    if (!line || /^(?:-{3,}|={3,}|"""|All rights reserved\.?)$/i.test(line)) return true;
    if (label === 'MIT-0' && /^(?:The MIT-Zero License|MIT No Attribution|MIT Zero)\.?$/i.test(line)) return true;
    if (/\b(?:except|excluding|excluded|restricted|restrictions?|only|unless|may|must|shall|no|not|without|prohibited|forbidden|subject to|use|permitted|commercial|requires?)\b/i.test(line) ||
        /\b(?:licensed to|training|cannot|allowed|royalty|permission|dual[- ]licensed|limited to|educational|redistribution|distribution)\b/i.test(line) ||
        /\b(?:noncommercial|banned|consent|conditions?|terms|license fee|agree|obtain|paid|payment|licensee|authorized)\b/i.test(line)) {
        return false;
    }
    if (/^(?:# |\*\*)?Copyright(?:[ \t]+|\(c\) *)\S/i.test(line) ||
        /^Author \d{4}(?:-\d{4})?, [\p{L} .-]+$/u.test(line)) return true;
    if (label === 'OFL-1.1') return /^[A-Z][a-zA-Z]+ Inc\.$/.test(line);
    if (label === 'ISC') return /^(?:The )?ISC License(?: \(ISC\))?$/i.test(line);
    if (label.startsWith('BSD-')) {
        return /^(?:# )?(?:The )?BSD ([234])-Clause License$/i.exec(line)?.[1] === label[4];
    }
    if (label !== 'MIT') return false;
    const heading = line.replace(/^#{1,6} /, '');
    if (/^\(?(?:The )?MIT Licen[cs]e(?: \((?:MIT|Expat)\))?\)?\.?$|^\(?MIT\)?$|^License(?: \(MIT\))?$/i.test(heading) ||
        /^This software is (?:released|licensed) under the MIT license:$/i.test(line) ||
        /^(?:MIT License|Original code|Port to TypeScript|TypeScript port|Modified work:) Copyright \S/i.test(line) ||
        /^MIT License & © [\p{L} .-]+$/u.test(line) ||
        /^https?:\/\/[\w.-]+(?:\/[\w.-]*)*$/.test(line)) return true;
    if (!repeated) return false;
    return /^(?:# Licensing|## [\w.-]+|under the following license:)$/.test(line) ||
        /^(?:Bundled with |(?:Prompt|Color) support is based on |Substantial portions of this code are adopted from |Portions of this code were borrowed from )https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(line) ||
        /^This license applies to (?:code|substantial parts of the codebase|parts of the `[\w./-]+` and `[\w./-]+` subdirectories) originating from the https:\/\/github\.com\/[\w.-]+\/[\w.-]+ repository:$/.test(line) ||
        /^This license applies to `[\w@./-]+` originating from https:\/\/github\.com\/[\w./-]+:$/.test(line) ||
        /^This license applies to substantial portions of the `[\w./-]+` file originating from the https:\/\/www\.npmjs\.com\/package\/[\w@./-]+ package:$/.test(line);
}

function mitBlocks(source, declared) {
    const start = 'Permission is hereby granted';
    // Limit the number of grants per file. Never truncate and approve a prefix.
    const blocks = source.split(/^Permission is hereby granted\b/m, 34);
    if (blocks.length < 2 || blocks.length > 33) return null;
    const repeated = blocks.length > 2;
    let prefix = blocks.shift();
    let label;
    for (const block of blocks) {
        const end = /OTHER\s+DEALINGS\s+IN\s+THE\s+SOFTWARE\.?(?=\n|$)/.exec(block);
        if (!end) return null;
        const offset = end.index + end[0].length;
        const text = (start + block.slice(0, offset)).replace(/SOFTWARE$/, 'SOFTWARE.')
            .replace('PROVIDED *AS IS*', 'PROVIDED "AS IS"');
        const hash = fingerprint(text);
        label = hash === noAttribution && declared === 'MIT-0' ? 'MIT-0' : templates.get(hash);
        if (!label || (repeated && label !== 'MIT') ||
            !prefix.split('\n').every(line => attribution(line, label, repeated))) return null;
        prefix = block.slice(offset);
    }
    return prefix.split('\n').every(line => !line || line === '"""') ? label : null;
}

exports.matchGrant = function(body, declared) {
    // Substitute only the standard appendix's copyright placeholder. The
    // digest still has to match the entire document, including the appendix.
    if (body.startsWith('Apache License') && body.includes('APPENDIX:')) {
        body = body.replace(/^[ \t]*(Copyright (?:\(c\) )?\d{4}(?:-\d{4})? [\p{L}\d ,.&@<>_-]{1,160})$/mu,
            (line, holder) => attribution(holder, 'Apache-2.0', false) ?
                'Copyright [yyyy] [name of copyright owner]' : line)
            .replace('brackets "{}"', 'brackets "[]"')
            .replace('Copyright {yyyy} {name of copyright owner}', 'Copyright [yyyy] [name of copyright owner]');
    }
    const full = templates.get(fingerprint(body));
    if (full) return full;
    const source = body.split('\n').map(line => line.trim()).join('\n');
    const start = /^(?:Permission to use|Redistribution and use|This Font Software is licensed|SIL OPEN FONT LICENSE)\b/m.exec(source);
    if (!start) return mitBlocks(source, declared);
    const label = templates.get(fingerprint(source.slice(start.index)));
    if (!label || !source.slice(0, start.index).split('\n').every(line => attribution(line, label, false))) {
        return null;
    }
    return label;
};
