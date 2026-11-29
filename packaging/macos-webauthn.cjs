const fs = require('node:fs');
const path = require('node:path');
const {execFileSync}=require('node:child_process');
const {X509Certificate}=require('node:crypto');

function readProvisioningProfile(file) {
  const xml=execFileSync('/usr/bin/security',['cms','-D','-i',file],{encoding:'utf8',stdio:['pipe','pipe','pipe']});
  const extract=(key,format)=>execFileSync('/usr/bin/plutil',['-extract',key,format,'-o','-','-'],{input:xml,encoding:'utf8'});
  const certificates=[...extract('DeveloperCertificates','xml1').matchAll(/<data>([\s\S]*?)<\/data>/g)]
    .map(match=>new X509Certificate(Buffer.from(match[1].replace(/\s/g,''),'base64')).fingerprint.replaceAll(':',''));
  return {...Object.fromEntries(['Platform','TeamIdentifier','Entitlements'].map(key=>[key,JSON.parse(extract(key,'json'))])),
    ExpirationDate:extract('ExpirationDate','raw').trim(),certificateFingerprints:certificates,
    ProvisionsAllDevices:/<key>ProvisionsAllDevices<\/key>\s*<true\s*\/>/.test(xml)};
}

function resolveDeveloperCertificate(identity) {
  const output=execFileSync('/usr/bin/security',['find-identity','-v','-p','codesigning'],{encoding:'utf8'});
  const matches=[...output.matchAll(/\b([A-Fa-f0-9]{40}) "(Developer ID Application:[^"]+)"/g)]
    .filter(match=>match[1].toUpperCase()===identity.toUpperCase() || match[2]===identity || match[2]===`Developer ID Application: ${identity}`);
  if (matches.length!==1) throw new Error('Select exactly one valid Developer ID Application certificate; use its fingerprint if names are ambiguous');
  return matches[0][1].toUpperCase();
}

function releaseWebAuthnSigning({identity,teamID='',profilePath,appID,outputDir},
  {readProfile=readProvisioningProfile,resolveCertificate=resolveDeveloperCertificate}={}) {
  if (!profilePath || !path.isAbsolute(profilePath) || !fs.statSync(profilePath,{throwIfNoEntry:false})?.isFile()) {
    throw new Error('Set PUDDING_MAC_WEBAUTHN_PROFILE to an absolute path to the matching Developer ID provisioning profile');
  }
  const team=signingTeam(identity,teamID), profile=readProfile(profilePath);
  validateWebAuthnProfile(profile,{teamID:team,appID});
  if (profile.ProvisionsAllDevices!==true || profile.Entitlements['get-task-allow']===true || profile.Entitlements['com.apple.security.get-task-allow']===true) {
    throw new Error('Release WebAuthn requires a Developer ID provisioning profile, not a device-limited development or App Store profile');
  }
  if (!profile.certificateFingerprints?.includes(resolveCertificate(identity))) {
    throw new Error('WebAuthn provisioning profile does not authorize the selected Developer ID signing certificate');
  }
  // Copy the validated bytes into the build output; signing must embed the same profile.
  fs.mkdirSync(outputDir,{recursive:true});
  const provisioningProfile=path.join(outputDir,`${appID}.provisionprofile`);
  fs.copyFileSync(profilePath,provisioningProfile);
  return {provisioningProfile,entitlements:webAuthnEntitlements({identity,teamID:team,appID,outputDir})};
}

function validateWebAuthnProfile(profile,{teamID,appID,now=Date.now()}) {
  const matches=(pattern,value)=>typeof pattern==='string' &&
    (pattern===value || (pattern.endsWith('*') && value.startsWith(pattern.slice(0,-1))));
  const entitlements=profile.Entitlements || {};
  if (!profile.Platform?.includes('OSX') || !profile.TeamIdentifier?.includes(teamID) ||
      !(Date.parse(profile.ExpirationDate)>now) ||
      !matches(entitlements['com.apple.application-identifier'],`${teamID}.${appID}`) ||
      !entitlements['keychain-access-groups']?.some(group=>matches(group,`${teamID}.${appID}.webauthn`))) {
    throw new Error(`WebAuthn provisioning profile must be unexpired and authorize macOS ${teamID}.${appID} and its keychain access group`);
  }
}

function signingTeam(identity,teamID) {
  // Apple Development names end in a person ID, not the developer Team ID.
  const identityTeam = identity.startsWith('Apple Development:') ? undefined : /\(([A-Z0-9]{10})\)$/.exec(identity)?.[1];
  const team = teamID || identityTeam;
  if (!/^[A-Z0-9]{10}$/.test(team || '') || (identityTeam && identityTeam !== team)) {
    throw new Error('WebAuthn requires the signing Team ID; use a named Developer ID identity or set PUDDING_MAC_TEAM_ID to its matching 10-character Team ID');
  }
  return team;
}

function webAuthnEntitlements({identity, appID, outputDir, teamID='', template=path.join(__dirname,'macos/entitlements.plist')}) {
  const team = signingTeam(identity,teamID);
  if (!/^[a-zA-Z0-9.-]+$/.test(appID)) throw new Error('invalid WebAuthn application identifier');
  const accessGroup=`${team}.${appID}.webauthn`;
  const xml=fs.readFileSync(template,'utf8').replace('</dict>',
    `  <key>com.apple.application-identifier</key>\n    <string>${team}.${appID}</string>\n`+
    `  <key>com.apple.developer.team-identifier</key>\n    <string>${team}</string>\n`+
    `  <key>keychain-access-groups</key>\n    <array><string>${accessGroup}</string></array>\n  </dict>`);
  fs.mkdirSync(outputDir,{recursive:true});
  const file=path.join(outputDir,`${appID}.entitlements.plist`);
  fs.writeFileSync(file,xml);
  return file;
}
module.exports={webAuthnEntitlements,signingTeam,readProvisioningProfile,validateWebAuthnProfile,releaseWebAuthnSigning};
