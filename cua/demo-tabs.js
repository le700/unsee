// Synthetic handles only. This demo never opens a site or signs in.
var demoTarget='https://www.douyin.com/video/1';
var demoList={filter(){return this;},count:async()=>1,first(){return this;},waitFor:async()=>{}};
var demoWork={id:'fixture-work',url:async()=>demoTarget,playwright:{
  locator:()=>demoList,evaluate:async()=>({source:demoTarget,authors:['https://www.douyin.com/user/fixtureauthor'],
    entries:[{rowId:'sample-1',parentPath:null,path:[0],sender:'https://www.douyin.com/user/fixturepeer',
      senderLabel:'Fixture',body:{kind:'text',text:'synthetic',truncated:false}}],
    cursor:[1],count:1,replies:0,gate:false,busy:false,end:false})}};
var demoViewer={id:'fixture-self',playwright:{evaluate:async()=>({path:'https://www.douyin.com/user/self',handles:['fixture']})}};
var session=unseeCuaSession(demoWork,demoViewer);
