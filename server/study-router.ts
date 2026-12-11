import express from 'express';
import { z } from 'zod';
import { settingsSchema, studyDate, StudyService } from './study.ts';

export function studyRouter(study: StudyService) {
  const router = express.Router();
  router.get('/topics', (_req,res)=>res.json(study.topics()));
  router.get('/dashboard', (_req,res)=>res.json(study.dashboard()));
  router.get('/analysis', (_req,res)=>res.json(study.analysis()));
  router.post('/settings', (req,res)=>res.json(study.updateSettings(req.body)));
  router.post('/plans', (req,res)=>res.status(201).json(study.createPlan(req.body)));
  router.post('/plans/:id', (req,res)=>res.json(study.changePlan(req.params.id,z.object({status:z.enum(['active','paused','ended','archived']).optional(),settings:settingsSchema.optional(),deadline:studyDate.nullable().optional(),topicIds:z.array(z.string()).min(1).optional(),reschedule:z.boolean().optional(),delete:z.boolean().optional()}).strict().parse(req.body))));
  router.post('/tasks/:id', (req,res)=>res.json(study.changeTask(req.params.id,z.object({status:z.enum(['pending','done','skipped','cancelled']).optional(),date:studyDate.optional()}).strict().parse(req.body))));
  router.post('/topics/:id/complete', (req,res)=>res.json(study.completeTopic(req.params.id)));
  router.post('/reviews/:id', (req,res)=>res.json(study.reviewChange(req.params.id,z.object({due:studyDate.optional(),paused:z.boolean().optional()}).strict().parse(req.body))));
  router.post('/wrong/:id', (req,res)=>res.json(study.enrollWrong(req.params.id,z.object({enrolled:z.boolean()}).strict().parse(req.body).enrolled)));
  router.post('/questions/:id/topic', (req,res)=>res.json(study.associate(req.params.id,z.object({topicId:z.string()}).strict().parse(req.body).topicId)));
  router.post('/runs', async(req,res)=>{
    const value=z.object({kind:z.enum(['review','original','variant','practice']),topicId:z.string().optional(),wrongId:z.string().uuid().optional(),taskId:z.string().uuid().optional()}).strict().parse(req.body);
    const controller=new AbortController(),close=()=>{if(!res.writableEnded)controller.abort();}; res.on('close',close);
    try { const detail=await study.startRun(value,{signal:req.accountSignal?AbortSignal.any([req.accountSignal,controller.signal]):controller.signal}); if(!res.destroyed)res.json({detail}); }
    finally {res.off('close',close);}
  });
  router.post('/runs/:id/regrade',(req,res)=>res.json({detail:study.retryUncertain(req.params.id)}));
  router.get('/resources',(req,res)=>res.json(study.resources(z.string().max(200).parse(req.query.q||''))));
  router.post('/resources',(req,res)=>res.status(201).json(study.saveResource(req.body)));
  router.post('/resources/:id',(req,res)=>res.json(study.saveResource(req.body,req.params.id)));
  router.post('/resources/:id/delete',(req,res)=>res.json(study.deleteResource(req.params.id)));
  return router;
}
