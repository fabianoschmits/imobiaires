export const safeToReconcile=({complete,count,previous})=>Boolean(complete&&count>0&&(!previous||count>=previous*0.5));
