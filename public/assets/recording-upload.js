(() => {
  'use strict';

  const chunkSize = 6 * 1024 * 1024;

  async function upload(file, state, progress) {
    const {endpoint,token,publishableKey,bucket,objectName} = state.resumable;
    const base = new URL(endpoint);
    const headers = {'Tus-Resumable':'1.0.0','x-signature':token,apikey:publishableKey};
    const request = (url, options) => fetch(url, {
      ...options, credentials:'omit', redirect:'error', signal:AbortSignal.timeout(180000),
      headers:{...headers,...options.headers}
    });
    function offset(response) {
      const value = response.headers.get('Upload-Offset');
      if (!/^\d+$/u.test(value || '') || Number(value) > file.size) {
        throw Error('Storage returned an invalid upload offset.');
      }
      return Number(value);
    }
    let position = 0;
    if (state.uploadUrl) {
      const response = await request(state.uploadUrl,{method:'HEAD'});
      if (response.status === 404 || response.status === 410) state.uploadUrl = undefined;
      else {
        if (!response.ok) throw Error('Could not resume the recording upload.');
        position = offset(response);
      }
    }
    if (!state.uploadUrl) {
      const metadata = Object.entries({bucketName:bucket,objectName,contentType:file.type.split(';')[0],cacheControl:'0'})
        .map(([key,value]) => key + ' ' + btoa(value)).join(',');
      const response = await request(base, {method:'POST', headers:{
        'Upload-Length':String(file.size),'Upload-Metadata':metadata,'x-upsert':'false'
      }});
      if (response.status !== 201) throw Error('Could not start the recording upload.');
      const location = response.headers.get('Location');
      if (!location) throw Error('Storage did not return an upload location.');
      const url = new URL(location,base);
      if (url.origin !== base.origin || url.username || url.password || url.hash ||
          !url.pathname.startsWith(base.pathname.replace(/\/$/u,'') + '/')) {
        throw Error('Storage returned an invalid upload location.');
      }
      state.uploadUrl = url.href;
    }
    progress(position,file.size);
    while (position < file.size) {
      const end = Math.min(position + chunkSize,file.size);
      const response = await request(state.uploadUrl, {method:'PATCH', body:file.slice(position,end),
        headers:{'Content-Type':'application/offset+octet-stream','Upload-Offset':String(position)}});
      if (response.status !== 204 || offset(response) !== end) {
        throw Error('Storage did not confirm the recording chunk.');
      }
      position = end;
      progress(position,file.size);
    }
  }

  if (typeof module === 'object') module.exports = {upload,chunkSize};
  else window.PHCRecordingUpload = {upload};
})();
